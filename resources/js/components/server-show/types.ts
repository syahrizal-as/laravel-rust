import type { PortListener } from '../ServerPortsPanel';
import type { S3Config, ServerItem } from '../../types';

export interface ProbeResultItem {
    id: number;
    status: string;
    reason_code: string | null;
    duration_ms: number;
    metrics: {
        uptime_seconds?: number;
        load_avg?: { one: number; five: number; fifteen: number };
        memory?: { total_mb: number; available_mb: number };
        disks?: { mount: string; usage_percent: number; inode_percent: number }[];
        services?: { name: string; active: boolean; sub_state: string }[];
        fail2ban?: {
            active: boolean;
            sshd_jail_active: boolean;
            currently_banned: number;
            total_banned_since_start: number;
            banned_ips?: string[];
        } | null;
        ssh_auth_summary?: {
            failed_recent: number;
            failed_sources?: { ip: string; attempts: number }[];
            accepted_sources: string[];
        } | null;
        firewall?: { active: boolean; default_incoming: string; exposed_db_ports: number[] } | null;
        listeners?: PortListener[];
        domains?: { domain: string; enabled: boolean; source: string }[];
        top_processes?: { pid: number; user: string; command: string; cpu_percent: number; mem_percent: number }[];
        db_processes?: {
            id: number;
            db_type: string;
            user: string;
            db: string | null;
            command: string;
            time_seconds: number;
            state: string | null;
            info: string | null;
        }[];
        [key: string]: unknown;
    };
    sanitized_evidence: Record<string, unknown>;
    observed_at: string;
}

export interface DomainCardSummary {
    domain: string;
    source: string;
    windowStart: string;
    windowSeconds: number;
    requests: number;
    status2xx: number;
    status3xx: number;
    status4xx: number;
    status5xx: number;
    loginPaths: Array<{ path: string; total: number; ok: number; failed: number }>;
    topPaths?: Array<{ path: string; count: number; status_4xx: number; status_5xx: number }>;
    topErrors: Array<{ message: string; count: number }>;
    parseErrors: number;
    collectedAt: string;
    sparkline24h: number[];
}

export interface IngestTokenSummary {
    id: number;
    name: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
    createdAt: string;
}

export type TabKey =
    | 'overview'
    | 'resources'
    | 'security'
    | 'domains'
    | 'checks'
    | 'endpoints'
    | 'maintenance'
    | 'config';

export interface EndpointFormData {
    endpoint_type: string;
    host: string;
    port: number;
    path: string;
    enabled: boolean;
}

export interface MaintenanceFormData {
    reason: string;
    starts_at: string;
    ends_at: string;
    allow_critical_security_drift: boolean;
}

export interface ServerUpdateFormData {
    label: string;
    hostname: string;
    provider: string;
    environment: string;
    lifecycle_status: ServerItem['lifecycle_status'];
    timezone: string;
    owner_team: string;
    collector_type: string;
    secret_reference: string;
    s3_config: S3Config;
    ssh_port: string;
    ssh_user: string;
    public_domains: string[];
    tags: string[];
}

export interface DeleteServerFormData {
    confirm_label: string;
}
