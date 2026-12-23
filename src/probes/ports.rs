use std::collections::BTreeSet;
use std::io::ErrorKind;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use serde_json::Value;
use tokio::net::{TcpStream, lookup_host};

pub const COMMON_PORTS: &[u16] = &[21, 22, 80, 443, 3306, 5432, 6379, 8080, 27017];
const MAX_PORTS: usize = 50;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

/// `Closed` means the host refused the connection, `Filtered` means nothing answered (usually a firewall).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PortStatus {
    Open,
    Closed,
    Filtered,
    Unknown,
}

impl PortStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Closed => "closed",
            Self::Filtered => "filtered",
            Self::Unknown => "unknown",
        }
    }
}

/// Configured ports come first so the cap can only drop ports discovered on the host.
pub fn ports_to_check(configured: impl IntoIterator<Item = u16>, listeners: &Value) -> BTreeSet<u16> {
    let mut ports: BTreeSet<u16> = COMMON_PORTS.iter().copied().chain(configured).collect();
    for port in public_tcp_listeners(listeners) {
        if ports.len() >= MAX_PORTS {
            break;
        }
        ports.insert(port);
    }
    ports.remove(&0);
    ports
}

fn public_tcp_listeners(listeners: &Value) -> BTreeSet<u16> {
    listeners
        .as_array()
        .into_iter()
        .flatten()
        .filter(|l| l["proto"].as_str().is_some_and(|proto| proto.starts_with("tcp")))
        .filter(|l| !l["bind_address"].as_str().is_some_and(is_loopback))
        .filter_map(|l| l["port"].as_u64().and_then(|port| u16::try_from(port).ok()))
        .collect()
}

fn is_loopback(bind_address: &str) -> bool {
    let address = bind_address.split('%').next().unwrap_or(bind_address);
    address
        .parse::<IpAddr>()
        .is_ok_and(|ip| ip.to_canonical().is_loopback())
}

pub async fn scan(host: &str, ports: BTreeSet<u16>) -> Vec<(u16, PortStatus)> {
    let address = match tokio::time::timeout(CONNECT_TIMEOUT, lookup_host((host, 0))).await {
        Ok(Ok(mut addresses)) => addresses.next(),
        _ => None,
    };
    let Some(address) = address else {
        return ports.into_iter().map(|port| (port, PortStatus::Unknown)).collect();
    };

    let mut checks = tokio::task::JoinSet::new();
    for port in ports {
        let target = SocketAddr::new(address.ip(), port);
        checks.spawn(async move { (port, check(target).await) });
    }
    checks.join_all().await
}

async fn check(target: SocketAddr) -> PortStatus {
    match tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(target)).await {
        Ok(Ok(_)) => PortStatus::Open,
        Ok(Err(err)) => match err.kind() {
            ErrorKind::ConnectionRefused => PortStatus::Closed,
            ErrorKind::HostUnreachable | ErrorKind::TimedOut => PortStatus::Filtered,
            _ => PortStatus::Unknown,
        },
        Err(_) => PortStatus::Filtered,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ports_to_check_adds_configured_ports_and_public_tcp_listeners_only() {
        let ports = ports_to_check(
            [2222],
            &json!([
                { "proto": "tcp", "bind_address": "0.0.0.0", "port": 9000 },
                { "proto": "tcp", "bind_address": "*", "port": 9001 },
                { "proto": "tcp", "bind_address": "127.0.0.53%lo", "port": 53 },
                { "proto": "tcp", "bind_address": "::1", "port": 631 },
                { "proto": "udp", "bind_address": "0.0.0.0", "port": 68 },
            ]),
        );

        assert!([22, 443, 2222, 9000, 9001].iter().all(|port| ports.contains(port)));
        assert!([53, 631, 68].iter().all(|port| !ports.contains(port)));
    }

    #[test]
    fn ports_to_check_caps_discovered_listeners_but_keeps_configured_ports() {
        let listeners: Vec<_> = (1000..1200)
            .map(|port| json!({ "proto": "tcp", "bind_address": "0.0.0.0", "port": port }))
            .collect();
        let ports = ports_to_check([60000], &json!(listeners));

        assert_eq!(ports.len(), MAX_PORTS);
        assert!(ports.contains(&60000));
    }
}
