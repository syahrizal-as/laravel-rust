export interface AuthUser {
    id: number;
    name: string;
    email: string;
    status: string;
    last_login_at: string | null;
}

export interface AuthContext {
    user: AuthUser;
    roles: string[];
    permissions: string[];
}

export interface NavMenuItem {
    id: number;
    parent_id: number | null;
    title: string;
    route_name: string;
    href: string;
    icon: string;
    permission_name: string | null;
    sort_order: number;
    is_active: boolean;
}

export interface S3Config {
    region: string;
    bucket: string;
    prefix: string;
    addressing_style: 'path' | 'virtual';
    port: number;
    max_object_age_seconds: number;
    min_object_count: number;
    list_limit: number;
}

export interface ServerItem {
    id: number;
    label: string;
    hostname: string;
    provider: string;
    environment: string;
    lifecycle_status: 'active' | 'maintenance' | 'retired' | 'unknown';
    timezone: string;
    owner_team: string | null;
    public_domains: string[];
    collector_type: string;
    secret_reference: string | null;
    s3_config?: Partial<S3Config>;
    tags: string[];
    created_at: string;
    updated_at: string;
}

export interface TransferCatalog {
    sources: { id: string; path: string; remotes: string[]; managed: boolean }[];
    remotes: { id: string; target: string; client_id: string | null; managed: boolean }[];
    file_lists: { id: string; path: string }[];
    source_roots: string[];
}

/** What Google last answered for an account; missing when it was never validated. */
export interface TransferRemoteCheck {
    ok: boolean;
    free: number | null;
    error: string | null;
    checked_at: string;
}

export type TransferRemoteChecks = Record<string, TransferRemoteCheck | null | undefined>;

export interface EndpointItem {
    id: number;
    server_id: number;
    endpoint_type: string;
    host: string;
    port: number;
    path: string | null;
    enabled: boolean;
}

export interface ServerPortItem {
    id: number;
    server_id: number;
    port: number;
    status: 'open' | 'closed' | 'filtered' | 'unknown';
    checked_at: string;
}

export interface MaintenanceWindowItem {
    id: number;
    server_id: number;
    reason: string;
    starts_at: string;
    ends_at: string;
    allow_critical_security_drift: boolean;
    created_by: number | null;
}

export interface AlertItem {
    id: number;
    server_id: number;
    rule_policy_id: number;
    rule_code: string;
    resource_key: string;
    fingerprint: string;
    state: 'open' | 'acknowledged' | 'resolved' | 'suppressed';
    severity: 'critical' | 'warning';
    title: string;
    reason_code: string;
    evidence: Record<string, unknown>;
    occurrence_count: number;
    first_seen_at: string;
    last_seen_at: string;
    resolved_at: string | null;
}

export interface SharedProps {
    name: string;
    status?: string | null;
    warning?: string | null;
    auth: AuthContext | null;
    navigation: NavMenuItem[];
    [key: string]: unknown;
}
