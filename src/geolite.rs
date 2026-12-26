use std::net::IpAddr;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

use maxminddb::{Reader, geoip2};

use crate::config::services::GeoLite;

const COUNTRY_FILE: &str = "GeoLite2-Country.mmdb";
const ASN_FILE: &str = "GeoLite2-ASN.mmdb";

#[derive(Debug, Default, PartialEq)]
pub struct IpOrigin {
    pub country_code: Option<String>,
    pub asn_number: Option<i64>,
    pub asn_org: Option<String>,
}

#[derive(Default)]
pub struct Databases {
    country: Option<Reader<Vec<u8>>>,
    asn: Option<Reader<Vec<u8>>>,
}

impl Databases {
    fn open(dir: &Path) -> Self {
        Self {
            country: open_database(&dir.join(COUNTRY_FILE)),
            asn: open_database(&dir.join(ASN_FILE)),
        }
    }

    pub fn origin_of(&self, ip: IpAddr) -> IpOrigin {
        let country = self
            .country
            .as_ref()
            .and_then(|db| db.lookup(ip).ok()?.decode::<geoip2::Country>().ok()?);
        let asn = self
            .asn
            .as_ref()
            .and_then(|db| db.lookup(ip).ok()?.decode::<geoip2::Asn>().ok()?);

        IpOrigin {
            country_code: country.and_then(|record| record.country.iso_code.map(str::to_owned)),
            asn_number: asn
                .as_ref()
                .and_then(|record| record.autonomous_system_number.map(i64::from)),
            asn_org: asn.and_then(|record| record.autonomous_system_organization.map(str::to_owned)),
        }
    }
}

type Version = [Option<SystemTime>; 2];

static LOADED: Mutex<Option<(String, Version, Arc<Databases>)>> = Mutex::new(None);

/// The local GeoLite2 databases, reopened whenever `geoipupdate` replaces a file.
pub fn databases() -> Arc<Databases> {
    let path = laravel::config().section::<GeoLite>().path.clone();
    let dir = Path::new(&path);
    let version = [COUNTRY_FILE, ASN_FILE].map(|file| dir.join(file).metadata().and_then(|meta| meta.modified()).ok());

    let mut loaded = LOADED.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((loaded_path, loaded_version, databases)) = loaded.as_ref()
        && *loaded_path == path
        && *loaded_version == version
    {
        return databases.clone();
    }

    let databases = Arc::new(Databases::open(dir));
    *loaded = Some((path, version, databases.clone()));
    databases
}

fn open_database(path: &Path) -> Option<Reader<Vec<u8>>> {
    Reader::open_readfile(path)
        .inspect_err(|error| tracing::warn!(path = %path.display(), %error, "GeoLite2 database unavailable"))
        .ok()
}
