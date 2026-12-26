import { Link, router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { IpGeoBadge, type IpGeoMap } from '../../components/IpGeoBadge';
import { defaultS3Config, S3ConfigFields } from '../../components/S3ConfigFields';
import { type PortListener, ServerPortsPanel } from '../../components/ServerPortsPanel';
import { AreaTrendChart, GaugeRing, LiveRefreshBar } from '../../components/TelemetryCharts';
import AppLayout from '../../layouts/AppLayout';
import type { AlertItem, EndpointItem, MaintenanceWindowItem, S3Config, ServerItem, ServerPortItem } from '../../types';

interface ProbeResultItem {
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

interface DomainCardSummary {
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

interface IngestTokenSummary {
    id: number;
    name: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
    createdAt: string;
}

interface ServerShowProps {
    server: ServerItem;
    endpoints: EndpointItem[];
    serverPorts?: ServerPortItem[];
    maintenanceWindows: MaintenanceWindowItem[];
    recentProbes: ProbeResultItem[];
    latestSshProbe: ProbeResultItem | null;
    openAlerts?: AlertItem[];
    domainSummaries?: DomainCardSummary[];
    ingestTokens?: IngestTokenSummary[];
    sshPort?: number;
    sshUser?: string;
    ipGeo?: IpGeoMap;
    canManage: boolean;
    canManageMaintenance: boolean;
}

type TabKey = 'overview' | 'resources' | 'security' | 'domains' | 'checks' | 'endpoints' | 'maintenance' | 'config';

function formatObservedWib(raw: string | null | undefined): string {
    if (!raw) return 'N/A';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })} WIB`;
}

function formatUptime(seconds: number | undefined): string {
    if (seconds === undefined || seconds < 0) return 'N/A';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
}

function isPublicBackupSentinel(tags: string[] | undefined, prefix: string): boolean {
    return Array.isArray(tags) && tags.includes('public') && prefix.endsWith('/.backup_manifest.json');
}

function formatS3Prefix(prefix: string, isPublicSentinel: boolean): string {
    if (isPublicSentinel) {
        return prefix.slice(0, -'.backup_manifest.json'.length);
    }
    return prefix || '(root)';
}

function formatPublicBytes(bytes: number): string {
    if (bytes >= 1_000_000_000_000) return `${(bytes / 1_000_000_000_000).toFixed(2)} TB`;
    if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
    if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
    if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
    return `${bytes} B`;
}

const TAB_DESCRIPTIONS: Record<TabKey, string> = {
    overview:
        'Summary of server health, CPU/RAM/disk gauges, host/network info, SSH & Fail2ban IP overview, and systemd services.',
    resources:
        'Detailed CPU load averages, available vs total memory, uptime, and historical CPU/RAM utilization charts.',
    security:
        'Security posture including Fail2ban jail status & banned IPs, UFW firewall rules, and SSH failed vs accepted source IPs.',
    domains:
        'Per-domain web access & error log summaries (requests, 4xx/5xx, login hits, top errors) from collector snapshots.',
    checks: 'Recent probe execution log showing status, reason codes, duration, sanitized evidence, and observation timestamps.',
    endpoints:
        'HTTP, HTTPS, TLS, and TCP service endpoints attached to this server for availability and port/certificate checks.',
    maintenance: 'Scheduled maintenance windows to mark the host in maintenance mode and suppress non-critical alerts.',
    config: 'Server lifecycle status and SSH collector private key reference (file:// path) used by monitoring workers.',
};

export default function ServerShow({
    server,
    endpoints,
    serverPorts = [],
    maintenanceWindows,
    recentProbes,
    latestSshProbe,
    openAlerts = [],
    domainSummaries = [],
    ingestTokens = [],
    sshPort = 22,
    sshUser = 'sentinel_ro',
    ipGeo = {},
    canManage,
    canManageMaintenance,
}: ServerShowProps) {
    const [tab, setTab] = useState<TabKey>('overview');
    const [tokenName, setTokenName] = useState('');
    const [creatingToken, setCreatingToken] = useState(false);
    const [probing, setProbing] = useState(false);
    const [showDelete, setShowDelete] = useState(false);

    const deleteForm = useForm({ confirm_label: '' });

    const endpointForm = useForm({
        endpoint_type: 'https',
        host: server.hostname,
        port: 443,
        path: '/',
        enabled: true,
    });

    const maintenanceForm = useForm({
        reason: '',
        starts_at: new Date().toISOString().slice(0, 16) + ':00Z',
        ends_at: new Date(Date.now() + 3600_000).toISOString().slice(0, 16) + ':00Z',
        allow_critical_security_drift: true,
    });

    const updateForm = useForm({
        label: server.label,
        hostname: server.hostname,
        provider: server.provider,
        environment: server.environment,
        lifecycle_status: server.lifecycle_status,
        timezone: server.timezone,
        owner_team: server.owner_team ?? '',
        collector_type: server.collector_type,
        secret_reference: server.secret_reference ?? '',
        s3_config: defaultS3Config(server.s3_config) as S3Config,
        ssh_port: String(sshPort),
        ssh_user: sshUser,
        public_domains: server.public_domains,
        tags: server.tags,
    });

    const runProbeNow = () => {
        setProbing(true);
        router.post(
            `/servers/${server.id}/probe`,
            {},
            {
                preserveScroll: true,
                onFinish: () => setProbing(false),
            },
        );
    };

    const submitEndpoint = (e: FormEvent) => {
        e.preventDefault();
        endpointForm.post(`/servers/${server.id}/endpoints`, {
            preserveScroll: true,
            onSuccess: () => endpointForm.reset('path'),
        });
    };

    const toggleEndpoint = (endpointId: number) => {
        router.patch(`/servers/${server.id}/endpoints/${endpointId}/toggle`, {}, { preserveScroll: true });
    };

    const deleteEndpoint = (endpointId: number) => {
        router.delete(`/servers/${server.id}/endpoints/${endpointId}`, { preserveScroll: true });
    };

    const submitMaintenance = (e: FormEvent) => {
        e.preventDefault();
        maintenanceForm.post(`/servers/${server.id}/maintenance`, {
            preserveScroll: true,
            onSuccess: () => maintenanceForm.reset('reason'),
        });
    };

    const submitUpdate = (e: FormEvent) => {
        e.preventDefault();
        updateForm.transform((formData) => ({
            ...formData,
            s3_config: formData.collector_type === 's3' ? formData.s3_config : undefined,
            ssh_port:
                formData.collector_type === 'ssh' && formData.ssh_port.trim() !== ''
                    ? Number(formData.ssh_port)
                    : undefined,
            ssh_user: formData.collector_type === 'ssh' ? formData.ssh_user.trim() : undefined,
        }));
        updateForm.patch(`/servers/${server.id}`, { preserveScroll: true });
    };

    const submitDelete = (e: FormEvent) => {
        e.preventDefault();
        deleteForm.delete(`/servers/${server.id}`);
    };

    const latestAny = recentProbes[0] ?? null;
    const isS3Server = server.collector_type === 's3';
    const latestS3Probe = recentProbes.find((p) => typeof p.metrics?.bucket === 'string') ?? null;
    const s3Cfg = defaultS3Config(server.s3_config);
    const isPublicS3Sentinel = isPublicBackupSentinel(server.tags, s3Cfg.prefix);
    const displayS3Prefix = formatS3Prefix(s3Cfg.prefix, isPublicS3Sentinel);
    const hasPublicManifestMetrics = typeof latestS3Probe?.metrics.manifest_key === 'string';
    const load = latestSshProbe?.metrics.load_avg;
    const mem = latestSshProbe?.metrics.memory;
    const memUsedMb = mem ? Math.max(0, mem.total_mb - mem.available_mb) : null;
    const memUsedPct = mem && mem.total_mb > 0 ? (memUsedMb! / mem.total_mb) * 100 : null;
    const memAvailPct = mem && mem.total_mb > 0 ? (mem.available_mb / mem.total_mb) * 100 : null;
    const cpuLoadPct = load ? Math.min(load.one * 25, 100) : null;
    const rootDisk = latestSshProbe?.metrics.disks?.[0] ?? null;
    const services = latestSshProbe?.metrics.services ?? [];
    const fail2ban = latestSshProbe?.metrics.fail2ban ?? null;
    const firewall = latestSshProbe?.metrics.firewall ?? null;
    const sshAuth = latestSshProbe?.metrics.ssh_auth_summary ?? null;
    const discoveredDomains = latestSshProbe?.metrics.domains ?? [];
    const topProcesses = latestSshProbe?.metrics.top_processes ?? [];
    const dbProcesses = latestSshProbe?.metrics.db_processes ?? [];

    const criticalReasons: string[] = [];
    const warningReasons: string[] = [];

    if (latestAny && latestAny.status !== 'success') {
        criticalReasons.push(
            `Last probe ${latestAny.status.toUpperCase()} (${latestAny.reason_code ?? 'check failed'})`,
        );
    }
    for (const alert of openAlerts) {
        if (alert.severity === 'critical') {
            criticalReasons.push(`Alert: ${alert.title}`);
        } else {
            warningReasons.push(`Alert: ${alert.title}`);
        }
    }
    for (const svc of services) {
        if (!svc.active) {
            criticalReasons.push(`Service ${svc.name} is ${svc.sub_state}`);
        }
    }
    if (memUsedPct !== null) {
        if (memUsedPct >= 90) criticalReasons.push(`RAM critical (${memUsedPct.toFixed(1)}% used)`);
        else if (memUsedPct >= 75) warningReasons.push(`RAM elevated (${memUsedPct.toFixed(1)}% used)`);
    }
    if (rootDisk) {
        if (rootDisk.usage_percent >= 90) criticalReasons.push(`Root disk critical (${rootDisk.usage_percent}% used)`);
        else if (rootDisk.usage_percent >= 75)
            warningReasons.push(`Root disk elevated (${rootDisk.usage_percent}% used)`);
    }
    if (fail2ban && !fail2ban.active) {
        warningReasons.push('Fail2ban service is inactive');
    }
    if (firewall && !firewall.active) {
        warningReasons.push('UFW firewall is inactive');
    }
    if (firewall && firewall.exposed_db_ports.length > 0) {
        criticalReasons.push(`Database port(s) exposed: ${firewall.exposed_db_ports.join(', ')}`);
    }
    if (sshAuth && sshAuth.failed_recent >= 25) {
        warningReasons.push(`High recent SSH failed attempts (${sshAuth.failed_recent})`);
    }

    const verdict =
        server.lifecycle_status === 'maintenance'
            ? {
                  label: 'MAINTENANCE',
                  title: 'Server dalam mode maintenance',
                  style: 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-200',
                  badge: 'bg-sky-500/20 text-sky-700 dark:text-sky-300',
                  reasons: ['Notifikasi alert non-kritis ditekan selama maintenance.'],
              }
            : !latestAny
              ? {
                    label: 'NO TELEMETRY',
                    title: 'Belum ada data probe',
                    style: 'border-slate-300 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300',
                    badge: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
                    reasons: ['Klik "Test Connection / Run Probe" untuk mengambil snapshot pertama.'],
                }
              : criticalReasons.length > 0
                ? {
                      label: 'ACTION REQUIRED',
                      title: 'Perlu Tindakan Segera',
                      style: 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200',
                      badge: 'bg-rose-500/20 text-rose-700 dark:text-rose-300',
                      reasons: [...criticalReasons, ...warningReasons],
                  }
                : warningReasons.length > 0
                  ? {
                        label: 'WARNING',
                        title: 'Perlu Perhatian',
                        style: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
                        badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
                        reasons: warningReasons,
                    }
                  : {
                        label: 'HEALTHY',
                        title: 'Server Sehat & Normal',
                        style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
                        badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
                        reasons: ['Semua probe sukses, resource normal, tidak ada alert terbuka.'],
                    };

    const sshHistory = [...recentProbes].reverse().filter((p) => p.metrics.load_avg || p.metrics.memory);
    const cpuPoints = sshHistory.filter((p) => p.metrics.load_avg?.one !== undefined);
    const cpuSeries = cpuPoints.map((p) => p.metrics.load_avg!.one);
    const cpuLabels = cpuPoints.map((p) => p.observed_at);

    const ramPoints = sshHistory.filter((p) => p.metrics.memory && p.metrics.memory.total_mb > 0);
    const ramSeries = ramPoints.map(
        (p) => ((p.metrics.memory!.total_mb - p.metrics.memory!.available_mb) / p.metrics.memory!.total_mb) * 100,
    );
    const ramLabels = ramPoints.map((p) => p.observed_at);

    const failedAttemptPoints = sshHistory.filter((p) => p.metrics.ssh_auth_summary?.failed_recent !== undefined);
    const failedAttemptsSeries = failedAttemptPoints.map((p) => p.metrics.ssh_auth_summary!.failed_recent);
    const failedAttemptsLabels = failedAttemptPoints.map((p) => p.observed_at);

    const bannedIpPoints = sshHistory.filter((p) => p.metrics.fail2ban?.currently_banned !== undefined);
    const bannedIpsSeries = bannedIpPoints.map((p) => p.metrics.fail2ban!.currently_banned);
    const bannedIpsLabels = bannedIpPoints.map((p) => p.observed_at);
    const securityTimeline = recentProbes.filter(
        (p) => p.metrics.ssh_auth_summary !== undefined || p.metrics.fail2ban !== undefined,
    );

    return (
        <AppLayout title={`Server: ${server.label}`}>
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Link
                        href="/servers"
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    >
                        ← Back to Server Inventory
                    </Link>

                    <div className="flex items-center gap-3">
                        <span className="rounded-full border border-slate-300 bg-white px-3 py-1 font-mono text-xs uppercase text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-300">
                            {server.lifecycle_status}
                        </span>
                        {canManage && !server.lifecycle_status.includes('retired') && (
                            <button
                                type="button"
                                onClick={runProbeNow}
                                disabled={probing}
                                className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                            >
                                {probing ? 'Running Probe...' : 'Test Connection / Run Probe'}
                            </button>
                        )}
                    </div>
                </div>

                <LiveRefreshBar intervalSeconds={10} label={`Live Node Telemetry (${server.hostname})`} />

                <div className={`rounded-xl border px-5 py-4 ${verdict.style}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                            <span
                                className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${verdict.badge}`}
                            >
                                {verdict.label}
                            </span>
                            <span className="text-sm font-semibold">{verdict.title}</span>
                        </div>
                        {openAlerts.length > 0 && (
                            <Link
                                href={`/alerts/${openAlerts[0].id}`}
                                className="font-mono text-xs font-semibold underline"
                            >
                                {openAlerts.length} open alert(s) →
                            </Link>
                        )}
                    </div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs opacity-90">
                        {verdict.reasons.map((reason, idx) => (
                            <li key={idx}>{reason}</li>
                        ))}
                    </ul>
                </div>

                <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                    {(
                        [
                            'overview',
                            'resources',
                            'security',
                            'domains',
                            'checks',
                            'endpoints',
                            'maintenance',
                            'config',
                        ] as TabKey[]
                    ).map((key) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setTab(key)}
                            title={TAB_DESCRIPTIONS[key]}
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition ${
                                tab === key
                                    ? 'bg-sky-500/15 text-sky-700 ring-1 ring-sky-500/30 dark:text-sky-300'
                                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                            }`}
                        >
                            {key}
                        </button>
                    ))}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/traffic`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Traffic →
                        </Link>
                    )}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/attacks`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Attacks →
                        </Link>
                    )}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/ops`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Ops Git →
                        </Link>
                    )}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/transfers`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Pindah ke GDrive →
                        </Link>
                    )}
                </div>

                <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                    <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">{tab}:</span>{' '}
                    {TAB_DESCRIPTIONS[tab]}
                </p>

                {tab === 'overview' && (
                    <div className="space-y-6">
                        <div className={isS3Server ? 'grid gap-4' : 'grid gap-4 md:grid-cols-4'}>
                            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="text-xs text-slate-500 dark:text-slate-400">Last Probe Status</div>
                                <div className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                    {latestAny ? latestAny.status.toUpperCase() : 'NO TELEMETRY'}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                                    {latestAny
                                        ? `${latestAny.duration_ms} ms · ${formatObservedWib(latestAny.observed_at)}`
                                        : server.hostname}
                                </div>
                                {latestAny?.reason_code && (
                                    <div className="mt-1 font-mono text-[11px] text-rose-500 dark:text-rose-400">
                                        {latestAny.reason_code}
                                    </div>
                                )}
                            </div>

                            {!isS3Server && (
                                <>
                                    <GaugeRing
                                        label="CPU Load (1m)"
                                        percent={cpuLoadPct}
                                        centerText={load ? load.one.toFixed(2) : 'N/A'}
                                        detail={
                                            load
                                                ? `5m: ${load.five} · 15m: ${load.fifteen} · Up: ${formatUptime(latestSshProbe?.metrics.uptime_seconds)}`
                                                : 'N/A'
                                        }
                                    />

                                    <GaugeRing
                                        label="Memory Used"
                                        percent={memUsedPct}
                                        detail={mem ? `${memUsedMb} / ${mem.total_mb} MB` : 'N/A'}
                                    />

                                    <GaugeRing
                                        label="Root Disk (/)"
                                        percent={rootDisk ? rootDisk.usage_percent : null}
                                        detail={rootDisk ? `Inodes: ${rootDisk.inode_percent}%` : 'N/A'}
                                    />
                                </>
                            )}
                        </div>

                        {!isS3Server && (
                            <div className="grid gap-6 lg:grid-cols-2">
                                <AreaTrendChart
                                    title="CPU Load (1m) Trend"
                                    subtitle="Collected by SSH read-only probe"
                                    values={cpuSeries}
                                    labels={cpuLabels}
                                    color="emerald"
                                />
                                <AreaTrendChart
                                    title="Memory Usage (%) Trend"
                                    subtitle="Used RAM percentage over recent checks"
                                    values={ramSeries}
                                    labels={ramLabels}
                                    unit="%"
                                    color="sky"
                                    maxScale={100}
                                />
                                <AreaTrendChart
                                    title="Failed SSH Attempts Trend"
                                    subtitle="Recent failed SSH attempts per probe snapshot"
                                    values={failedAttemptsSeries}
                                    labels={failedAttemptsLabels}
                                    color="amber"
                                />
                                <AreaTrendChart
                                    title="Fail2ban Active Bans Trend"
                                    subtitle="Currently banned IPs per probe snapshot"
                                    values={bannedIpsSeries}
                                    labels={bannedIpsLabels}
                                    color="rose"
                                />
                            </div>
                        )}

                        <div className="grid gap-6 lg:grid-cols-2">
                            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Host & Network Details
                                    </h2>
                                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                        {server.provider} · {server.environment}
                                    </span>
                                </div>
                                <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
                                    <div>
                                        <dt className="text-slate-500 dark:text-slate-400">Hostname / IP</dt>
                                        <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono font-semibold text-slate-900 dark:text-white">
                                            <span>{server.hostname}</span>
                                            <IpGeoBadge geo={ipGeo[server.hostname]} showCountryName />
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-slate-500 dark:text-slate-400">Collector</dt>
                                        <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                            {server.collector_type}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-slate-500 dark:text-slate-400">Owner Team</dt>
                                        <dd className="mt-0.5 text-slate-800 dark:text-slate-200">
                                            {server.owner_team || 'Unassigned'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-slate-500 dark:text-slate-400">Timezone</dt>
                                        <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                            {server.timezone}
                                        </dd>
                                    </div>
                                    {server.public_domains.length > 0 && (
                                        <div className="col-span-2">
                                            <dt className="text-slate-500 dark:text-slate-400">
                                                Public Domains (Configured)
                                            </dt>
                                            <dd className="mt-1 flex flex-wrap gap-1.5">
                                                {server.public_domains.map((domain) => (
                                                    <span
                                                        key={domain}
                                                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                                    >
                                                        {domain}
                                                    </span>
                                                ))}
                                            </dd>
                                        </div>
                                    )}
                                    <div className="col-span-2">
                                        <dt className="text-slate-500 dark:text-slate-400">
                                            Discovered Server Domains ({discoveredDomains.length})
                                        </dt>
                                        <dd className="mt-1 flex flex-wrap gap-1.5">
                                            {discoveredDomains.length > 0 ? (
                                                discoveredDomains.map((item) => (
                                                    <span
                                                        key={item.domain}
                                                        className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                                                            item.enabled
                                                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                                                : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                                                        }`}
                                                        title={`${item.source} (${item.enabled ? 'sites-enabled' : 'sites-available'})`}
                                                    >
                                                        {item.domain}
                                                        {!item.enabled ? ' (disabled)' : ''}
                                                    </span>
                                                ))
                                            ) : (
                                                <span className="text-slate-400">
                                                    None discovered (update remote collector to scan Nginx/Apache)
                                                </span>
                                            )}
                                        </dd>
                                    </div>
                                </dl>
                            </section>

                            {server.collector_type === 's3' && (
                                <section className="rounded-xl border border-sky-200 bg-white p-5 shadow-sm dark:border-sky-900/60 dark:bg-slate-900/70 dark:shadow-none">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                                Object Storage (S3)
                                            </h2>
                                            <span className="rounded bg-sky-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-sky-700 ring-1 ring-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-900">
                                                S3 · {s3Cfg.addressing_style}
                                            </span>
                                        </div>
                                        {latestS3Probe && (
                                            <span
                                                className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                                    latestS3Probe.status === 'success'
                                                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                                        : latestS3Probe.status === 'warning'
                                                          ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                                          : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                                }`}
                                            >
                                                {latestS3Probe.status}
                                                {latestS3Probe.reason_code ? ` · ${latestS3Probe.reason_code}` : ''}
                                            </span>
                                        )}
                                    </div>

                                    {latestS3Probe?.metrics.freshness_verified === false && (
                                        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                                            Kesegaran backup belum bisa diverifikasi (
                                            <span className="font-mono">freshness_verified=false</span>). Pastikan
                                            kredensial memiliki izin <span className="font-mono">s3:ListBucket</span>.
                                        </div>
                                    )}

                                    <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                                        <div>
                                            <dt className="text-slate-500 dark:text-slate-400">Endpoint</dt>
                                            <dd className="mt-0.5 font-mono text-slate-900 dark:text-white">
                                                https://{server.hostname}:{s3Cfg.port}
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-slate-500 dark:text-slate-400">Bucket / Region</dt>
                                            <dd className="mt-0.5 font-mono text-slate-900 dark:text-white">
                                                {s3Cfg.bucket || '-'} ({s3Cfg.region})
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-slate-500 dark:text-slate-400">Prefix</dt>
                                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                {displayS3Prefix}
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-slate-500 dark:text-slate-400">Threshold</dt>
                                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                max {Math.round(s3Cfg.max_object_age_seconds / 3600)}h · min{' '}
                                                {s3Cfg.min_object_count} obj
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-slate-500 dark:text-slate-400">Latency / Probe</dt>
                                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                {latestS3Probe ? `${latestS3Probe.duration_ms} ms` : '-'}
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-slate-500 dark:text-slate-400">Secret File</dt>
                                            <dd className="mt-0.5 truncate font-mono text-slate-700 dark:text-slate-300">
                                                {server.secret_reference
                                                    ? 'file:///... (configured)'
                                                    : 'not configured'}
                                            </dd>
                                        </div>
                                        {isPublicS3Sentinel && (
                                            <>
                                                <div>
                                                    <dt className="text-slate-500 dark:text-slate-400">
                                                        Ukuran Public
                                                    </dt>
                                                    <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                        {hasPublicManifestMetrics &&
                                                        typeof latestS3Probe?.metrics.total_size_bytes === 'number'
                                                            ? formatPublicBytes(latestS3Probe.metrics.total_size_bytes)
                                                            : 'Tidak tersedia'}
                                                    </dd>
                                                </div>
                                                <div>
                                                    <dt className="text-slate-500 dark:text-slate-400">
                                                        Jumlah Object
                                                    </dt>
                                                    <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                        {hasPublicManifestMetrics &&
                                                        typeof latestS3Probe?.metrics.object_count === 'number'
                                                            ? latestS3Probe.metrics.object_count.toLocaleString('en-US')
                                                            : 'Tidak tersedia'}
                                                    </dd>
                                                </div>
                                            </>
                                        )}
                                        {!isPublicS3Sentinel &&
                                            latestS3Probe &&
                                            typeof latestS3Probe.metrics.latest_key === 'string' &&
                                            (() => {
                                                const isDailyGroup =
                                                    latestS3Probe.metrics.display_mode === 'daily_group';
                                                const displayKey =
                                                    isDailyGroup && typeof latestS3Probe.metrics.group_key === 'string'
                                                        ? latestS3Probe.metrics.group_key
                                                        : String(latestS3Probe.metrics.latest_key);
                                                const sizeBytes = isDailyGroup
                                                    ? latestS3Probe.metrics.group_size_bytes
                                                    : latestS3Probe.metrics.latest_size_bytes;
                                                const objCount = isDailyGroup
                                                    ? latestS3Probe.metrics.group_object_count
                                                    : latestS3Probe.metrics.object_count;

                                                return (
                                                    <>
                                                        <div className="col-span-2 sm:col-span-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                                                            <dt className="text-slate-500 dark:text-slate-400">
                                                                {isDailyGroup
                                                                    ? 'Folder Harian Terbaru'
                                                                    : 'Object Terbaru'}
                                                            </dt>
                                                            <dd className="mt-0.5 break-all font-mono text-slate-900 dark:text-white">
                                                                {displayKey}
                                                            </dd>
                                                        </div>
                                                        <div>
                                                            <dt className="text-slate-500 dark:text-slate-400">
                                                                Umur Object
                                                            </dt>
                                                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                                {typeof latestS3Probe.metrics.latest_age_seconds ===
                                                                'number'
                                                                    ? `${Math.floor(latestS3Probe.metrics.latest_age_seconds / 3600)}j ${Math.floor((latestS3Probe.metrics.latest_age_seconds % 3600) / 60)}m`
                                                                    : '-'}
                                                            </dd>
                                                        </div>
                                                        <div>
                                                            <dt className="text-slate-500 dark:text-slate-400">
                                                                Ukuran
                                                            </dt>
                                                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                                {typeof sizeBytes === 'number'
                                                                    ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
                                                                    : '-'}
                                                            </dd>
                                                        </div>
                                                        <div>
                                                            <dt className="text-slate-500 dark:text-slate-400">
                                                                Jumlah Object
                                                            </dt>
                                                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                                {typeof objCount === 'number' ? objCount : '-'}
                                                            </dd>
                                                        </div>
                                                    </>
                                                );
                                            })()}
                                    </dl>
                                </section>
                            )}

                            {!isS3Server && (
                                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                    <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                            SSH & Fail2ban IP Summary
                                        </h2>
                                        <button
                                            type="button"
                                            onClick={() => setTab('security')}
                                            className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                                        >
                                            Full Security Tab →
                                        </button>
                                    </div>
                                    <div className="mt-4 space-y-3 text-xs">
                                        <div>
                                            <div className="text-slate-500 dark:text-slate-400">
                                                Accepted SSH IPs ({sshAuth?.accepted_sources.length ?? 0})
                                            </div>
                                            <div className="mt-1 flex flex-wrap gap-1.5 font-mono">
                                                {sshAuth && sshAuth.accepted_sources.length > 0 ? (
                                                    sshAuth.accepted_sources.map((ip) => (
                                                        <span
                                                            key={ip}
                                                            className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300"
                                                        >
                                                            <span>{ip}</span>
                                                            <IpGeoBadge geo={ipGeo[ip]} />
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span className="text-slate-400">None recorded</span>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <div className="text-slate-500 dark:text-slate-400">
                                                Fail2ban Banned IPs ({fail2ban?.currently_banned ?? 0} active ·{' '}
                                                {fail2ban?.total_banned_since_start ?? 0} total)
                                            </div>
                                            <div className="mt-1 flex flex-wrap gap-1.5 font-mono">
                                                {fail2ban?.banned_ips && fail2ban.banned_ips.length > 0 ? (
                                                    fail2ban.banned_ips.map((ip) => (
                                                        <span
                                                            key={ip}
                                                            className="inline-flex items-center gap-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-700 dark:text-rose-300"
                                                        >
                                                            <span>{ip}</span>
                                                            <IpGeoBadge geo={ipGeo[ip]} />
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span className="text-slate-400">None currently banned</span>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <div className="text-slate-500 dark:text-slate-400">
                                                Recent Failed SSH Attempts ({sshAuth?.failed_recent ?? 0})
                                            </div>
                                            <div className="mt-1 flex flex-wrap gap-1.5 font-mono">
                                                {sshAuth?.failed_sources && sshAuth.failed_sources.length > 0 ? (
                                                    sshAuth.failed_sources.map((src) => (
                                                        <span
                                                            key={src.ip}
                                                            className="inline-flex items-center gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300"
                                                        >
                                                            <span>
                                                                {src.ip} ({src.attempts}x)
                                                            </span>
                                                            <IpGeoBadge geo={ipGeo[src.ip]} />
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span className="text-slate-400">
                                                        {sshAuth && sshAuth.failed_recent > 0
                                                            ? 'Per-IP breakdown not in snapshot (update remote collector)'
                                                            : 'None'}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </section>
                            )}
                        </div>

                        {!isS3Server && (
                            <ServerPortsPanel
                                ports={serverPorts}
                                listeners={latestSshProbe?.metrics.listeners}
                                sshPort={sshPort}
                            />
                        )}

                        {services.length > 0 && (
                            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Systemd Services
                                </h2>
                                <div className="mt-3 grid gap-3 sm:grid-cols-2 md:grid-cols-5">
                                    {services.map((svc) => (
                                        <div
                                            key={svc.name}
                                            className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950"
                                        >
                                            <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                                                {svc.name}
                                            </span>
                                            <span
                                                className={`h-2.5 w-2.5 rounded-full ${
                                                    svc.active ? 'bg-emerald-500' : 'bg-rose-500'
                                                }`}
                                                title={svc.sub_state}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}

                        {topProcesses.length > 0 && (
                            <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                    <div>
                                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                            Top Processes (CPU & RAM)
                                        </h2>
                                        <p className="font-mono text-[11px] text-slate-400">
                                            Snapshot: {formatObservedWib(latestSshProbe?.observed_at)}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setTab('resources')}
                                        className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                                    >
                                        Full Resources Tab →
                                    </button>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs">
                                        <thead>
                                            <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                                <th className="px-5 py-2.5">PID</th>
                                                <th className="px-5 py-2.5">Command</th>
                                                <th className="px-5 py-2.5">User</th>
                                                <th className="px-5 py-2.5 text-right">CPU %</th>
                                                <th className="px-5 py-2.5 text-right">RAM %</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                            {topProcesses.slice(0, 5).map((proc) => (
                                                <tr key={`${proc.pid}-${proc.command}`}>
                                                    <td className="px-5 py-2 text-slate-400">{proc.pid}</td>
                                                    <td className="px-5 py-2 font-semibold text-slate-900 dark:text-white">
                                                        {proc.command}
                                                    </td>
                                                    <td className="px-5 py-2 text-slate-500 dark:text-slate-400">
                                                        {proc.user}
                                                    </td>
                                                    <td
                                                        className={`px-5 py-2 text-right font-semibold ${
                                                            proc.cpu_percent >= 50
                                                                ? 'text-rose-600 dark:text-rose-400'
                                                                : proc.cpu_percent >= 20
                                                                  ? 'text-amber-600 dark:text-amber-300'
                                                                  : 'text-slate-700 dark:text-slate-200'
                                                        }`}
                                                    >
                                                        {proc.cpu_percent.toFixed(1)}%
                                                    </td>
                                                    <td className="px-5 py-2 text-right text-slate-600 dark:text-slate-300">
                                                        {proc.mem_percent.toFixed(1)}%
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </section>
                        )}
                    </div>
                )}

                {tab === 'resources' && (
                    <div className="space-y-6">
                        {!latestSshProbe ? (
                            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                                No CPU/RAM telemetry collected yet. Click <strong>Test Connection / Run Probe</strong>{' '}
                                above to collect a snapshot.
                            </div>
                        ) : (
                            <>
                                <div className="grid gap-4 md:grid-cols-3">
                                    <GaugeRing
                                        label="CPU Load (1m)"
                                        percent={cpuLoadPct}
                                        centerText={load ? load.one.toFixed(2) : 'N/A'}
                                        detail={load ? `5m: ${load.five} · 15m: ${load.fifteen}` : 'N/A'}
                                    />
                                    <GaugeRing
                                        label="Memory (Available / Total)"
                                        percent={memAvailPct}
                                        higherIsBetter
                                        detail={mem ? `${mem.available_mb} / ${mem.total_mb} MB` : 'N/A'}
                                    />
                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">Uptime</div>
                                        <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-white">
                                            {formatUptime(latestSshProbe.metrics.uptime_seconds)}
                                        </div>
                                    </div>
                                </div>

                                <div className="grid gap-6 lg:grid-cols-2">
                                    <AreaTrendChart
                                        title="CPU Load (1m) History"
                                        values={cpuSeries}
                                        labels={cpuLabels}
                                        color="emerald"
                                    />
                                    <AreaTrendChart
                                        title="RAM Usage (%) History"
                                        values={ramSeries}
                                        labels={ramLabels}
                                        unit="%"
                                        color="sky"
                                        maxScale={100}
                                    />
                                </div>

                                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                        <div>
                                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                                Top Processes (Heavy CPU / RAM)
                                            </h3>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                                Sorted by CPU utilization · Snapshot:{' '}
                                                <span className="font-mono">
                                                    {formatObservedWib(latestSshProbe.observed_at)}
                                                </span>
                                            </p>
                                        </div>
                                        <span className="font-mono text-xs text-slate-400">
                                            {topProcesses.length} processes
                                        </span>
                                    </div>
                                    {topProcesses.length === 0 ? (
                                        <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                            No process data in this snapshot yet. Update remote{' '}
                                            <code>/usr/local/sbin/sentinel-collector</code> from{' '}
                                            <code>ops/collector/sentinel-collector</code> and run a fresh probe.
                                        </div>
                                    ) : (
                                        <div className="overflow-x-auto">
                                            <table className="w-full text-left text-xs">
                                                <thead>
                                                    <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                                        <th className="px-5 py-2.5">PID</th>
                                                        <th className="px-5 py-2.5">Command</th>
                                                        <th className="px-5 py-2.5">User</th>
                                                        <th className="px-5 py-2.5 text-right">CPU %</th>
                                                        <th className="px-5 py-2.5 text-right">RAM %</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                                    {topProcesses.map((proc) => (
                                                        <tr
                                                            key={`${proc.pid}-${proc.command}`}
                                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                                        >
                                                            <td className="px-5 py-2.5 text-slate-400">{proc.pid}</td>
                                                            <td className="px-5 py-2.5 font-semibold text-slate-900 dark:text-white">
                                                                {proc.command}
                                                            </td>
                                                            <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">
                                                                {proc.user}
                                                            </td>
                                                            <td
                                                                className={`px-5 py-2.5 text-right font-semibold ${
                                                                    proc.cpu_percent >= 50
                                                                        ? 'text-rose-600 dark:text-rose-400'
                                                                        : proc.cpu_percent >= 20
                                                                          ? 'text-amber-600 dark:text-amber-300'
                                                                          : 'text-slate-700 dark:text-slate-200'
                                                                }`}
                                                            >
                                                                {proc.cpu_percent.toFixed(1)}%
                                                            </td>
                                                            <td className="px-5 py-2.5 text-right text-slate-600 dark:text-slate-300">
                                                                {proc.mem_percent.toFixed(1)}%
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </section>

                                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                        <div>
                                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                                Active DB Queries (SHOW PROCESSLIST)
                                            </h3>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                                Non-sleep database queries with sanitized literals · Snapshot:{' '}
                                                <span className="font-mono">
                                                    {formatObservedWib(latestSshProbe.observed_at)}
                                                </span>
                                            </p>
                                        </div>
                                        <span className="font-mono text-xs text-slate-400">
                                            {dbProcesses.length} active
                                        </span>
                                    </div>
                                    {dbProcesses.length === 0 ? (
                                        <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                            No active DB queries recorded in this snapshot (or{' '}
                                            <code>/usr/local/sbin/sentinel-mysql-processlist</code> is not configured).
                                        </div>
                                    ) : (
                                        <div className="overflow-x-auto">
                                            <table className="w-full text-left text-xs">
                                                <thead>
                                                    <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                                        <th className="px-5 py-2.5">ID</th>
                                                        <th className="px-5 py-2.5">DB</th>
                                                        <th className="px-5 py-2.5">User</th>
                                                        <th className="px-5 py-2.5">Command</th>
                                                        <th className="px-5 py-2.5 text-right">Time</th>
                                                        <th className="px-5 py-2.5">State</th>
                                                        <th className="px-5 py-2.5">Query</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                                    {dbProcesses.map((q) => (
                                                        <tr
                                                            key={q.id}
                                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                                        >
                                                            <td className="px-5 py-2.5 text-slate-400">{q.id}</td>
                                                            <td className="px-5 py-2.5 text-slate-900 dark:text-white">
                                                                {q.db ?? '—'}
                                                            </td>
                                                            <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">
                                                                {q.user}
                                                            </td>
                                                            <td className="px-5 py-2.5 text-slate-600 dark:text-slate-300">
                                                                {q.command}
                                                            </td>
                                                            <td
                                                                className={`px-5 py-2.5 text-right font-semibold ${
                                                                    q.command === 'Daemon'
                                                                        ? 'text-slate-400'
                                                                        : q.time_seconds >= 10
                                                                          ? 'text-rose-600 dark:text-rose-400'
                                                                          : q.time_seconds >= 3
                                                                            ? 'text-amber-600 dark:text-amber-300'
                                                                            : 'text-slate-700 dark:text-slate-200'
                                                                }`}
                                                            >
                                                                {q.time_seconds}s
                                                            </td>
                                                            <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">
                                                                {q.state ?? '—'}
                                                            </td>
                                                            <td className="max-w-md truncate px-5 py-2.5 text-slate-700 dark:text-slate-200">
                                                                {q.info ?? '—'}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </section>
                            </>
                        )}
                    </div>
                )}

                {tab === 'security' &&
                    (() => {
                        const failedSources = sshAuth?.failed_sources ?? [];
                        const acceptedSources = sshAuth?.accepted_sources ?? [];
                        const failedListedTotal = failedSources.reduce((sum, src) => sum + src.attempts, 0);

                        return (
                            <div className="space-y-6">
                                <div className="grid gap-4 md:grid-cols-3">
                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            Fail2ban Posture
                                        </div>
                                        {fail2ban ? (
                                            <div className="mt-2 space-y-1 font-mono text-xs">
                                                <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                                                    {fail2ban.active ? 'ACTIVE' : 'INACTIVE'} (sshd:{' '}
                                                    {fail2ban.sshd_jail_active ? 'ok' : 'down'})
                                                </div>
                                                <div className="text-slate-600 dark:text-slate-300">
                                                    Currently banned: {fail2ban.currently_banned}
                                                </div>
                                                <div className="text-slate-400">
                                                    Total since start: {fail2ban.total_banned_since_start}
                                                </div>
                                                <div className="pt-1 text-slate-600 dark:text-slate-300">
                                                    Banned IPs:{' '}
                                                    {fail2ban.banned_ips && fail2ban.banned_ips.length > 0
                                                        ? fail2ban.banned_ips.join(', ')
                                                        : 'None'}
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                                        )}
                                    </div>

                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">UFW Firewall</div>
                                        {firewall ? (
                                            <div className="mt-2 space-y-1 font-mono text-xs">
                                                <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                                                    {firewall.active ? 'ACTIVE' : 'INACTIVE'} (default:{' '}
                                                    {firewall.default_incoming})
                                                </div>
                                                <div className="text-slate-600 dark:text-slate-300">
                                                    Exposed DB ports:{' '}
                                                    {firewall.exposed_db_ports.length === 0
                                                        ? 'None'
                                                        : firewall.exposed_db_ports.join(', ')}
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                                        )}
                                    </div>

                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            SSH Auth Summary (Recent)
                                        </div>
                                        {sshAuth ? (
                                            <div className="mt-2 space-y-1 font-mono text-xs">
                                                <div className="text-sm font-semibold text-amber-600 dark:text-amber-300">
                                                    Failed attempts: {sshAuth.failed_recent}
                                                </div>
                                                <div className="text-slate-600 dark:text-slate-300">
                                                    Unique attacker IPs: {failedSources.length}
                                                </div>
                                                <div className="text-emerald-600 dark:text-emerald-400">
                                                    Accepted IPs: {acceptedSources.length}
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                                        )}
                                    </div>
                                </div>

                                {sshAuth && (
                                    <div className="grid gap-6 lg:grid-cols-2">
                                        <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                                <div>
                                                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                                        Failed SSH Attempts Breakdown
                                                    </h3>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                                        {failedSources.length > 0
                                                            ? `Showing ${failedSources.length} source IPs (${failedListedTotal} of ${sshAuth.failed_recent} recent attempts)`
                                                            : `Total ${sshAuth.failed_recent} failed attempts recorded`}
                                                    </p>
                                                </div>
                                                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                                                    {sshAuth.failed_recent} failed
                                                </span>
                                            </div>
                                            {failedSources.length === 0 ? (
                                                <div className="space-y-3 p-5 text-xs text-slate-500 dark:text-slate-400">
                                                    <p>
                                                        {sshAuth.failed_recent > 0
                                                            ? 'Per-IP breakdown (failed_sources) was not returned by the remote collector on this snapshot. Update /usr/local/sbin/sentinel-collector on the target server from ops/collector/sentinel-collector, then run a fresh probe.'
                                                            : 'No failed SSH attempts in recent journal window.'}
                                                    </p>
                                                    {fail2ban?.banned_ips && fail2ban.banned_ips.length > 0 && (
                                                        <div>
                                                            <div className="mb-1.5 font-medium text-slate-700 dark:text-slate-300">
                                                                Currently Banned IPs (from Fail2ban):
                                                            </div>
                                                            <div className="flex flex-wrap gap-1.5 font-mono">
                                                                {fail2ban.banned_ips.map((ip) => (
                                                                    <span
                                                                        key={ip}
                                                                        className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-700 dark:text-rose-300"
                                                                    >
                                                                        {ip}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="max-h-96 overflow-y-auto">
                                                    <table className="w-full text-left text-xs">
                                                        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
                                                            <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                                                <th className="px-5 py-2.5">#</th>
                                                                <th className="px-5 py-2.5">Source IP</th>
                                                                <th className="px-5 py-2.5">Country</th>
                                                                <th className="px-5 py-2.5 text-right">Attempts</th>
                                                                <th className="px-5 py-2.5 text-right">Share</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                                            {failedSources.map((src, idx) => {
                                                                const sharePct =
                                                                    sshAuth.failed_recent > 0
                                                                        ? Math.round(
                                                                              (src.attempts / sshAuth.failed_recent) *
                                                                                  100,
                                                                          )
                                                                        : 0;
                                                                const isBanned = fail2ban?.banned_ips?.includes(src.ip);
                                                                return (
                                                                    <tr
                                                                        key={src.ip}
                                                                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                                                    >
                                                                        <td className="px-5 py-2.5 text-slate-400">
                                                                            {idx + 1}
                                                                        </td>
                                                                        <td className="px-5 py-2.5 text-slate-900 dark:text-white">
                                                                            <span>{src.ip}</span>
                                                                            {isBanned && (
                                                                                <span className="ml-2 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                                                                                    BANNED
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                        <td className="px-5 py-2.5">
                                                                            {ipGeo[src.ip] ? (
                                                                                <IpGeoBadge
                                                                                    geo={ipGeo[src.ip]}
                                                                                    showCountryName
                                                                                />
                                                                            ) : (
                                                                                <span className="text-slate-400">
                                                                                    —
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                        <td className="px-5 py-2.5 text-right font-semibold text-amber-600 dark:text-amber-300">
                                                                            {src.attempts}x
                                                                        </td>
                                                                        <td className="px-5 py-2.5 text-right text-slate-500 dark:text-slate-400">
                                                                            {sharePct}%
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            })}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </section>

                                        <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                                <div>
                                                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                                        Accepted SSH Source IPs
                                                    </h3>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                                        IPs with successful SSH authentication in recent journal
                                                    </p>
                                                </div>
                                                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                                    {acceptedSources.length} accepted
                                                </span>
                                            </div>
                                            <div className="p-5">
                                                {acceptedSources.length === 0 ? (
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                                        No accepted SSH logins in recent journal window.
                                                    </p>
                                                ) : (
                                                    <div className="flex flex-wrap gap-2">
                                                        {acceptedSources.map((ip) => (
                                                            <span
                                                                key={ip}
                                                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs font-medium text-emerald-700 dark:text-emerald-300"
                                                            >
                                                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                                                <span>{ip}</span>
                                                                <IpGeoBadge geo={ipGeo[ip]} />
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </section>
                                    </div>
                                )}

                                <div className="grid gap-6 lg:grid-cols-2">
                                    <AreaTrendChart
                                        title="Failed SSH Attempts Trend"
                                        subtitle="Recent failed SSH attempts per probe snapshot"
                                        values={failedAttemptsSeries}
                                        labels={failedAttemptsLabels}
                                        color="amber"
                                    />
                                    <AreaTrendChart
                                        title="Fail2ban Active Bans Trend"
                                        subtitle="Currently banned IPs per probe snapshot"
                                        values={bannedIpsSeries}
                                        labels={bannedIpsLabels}
                                        color="rose"
                                    />
                                </div>

                                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                        <div>
                                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                                SSH Attack & Ban Timeline
                                            </h3>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                                Snapshot observation times showing when failed attempts and bans were
                                                detected
                                            </p>
                                        </div>
                                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                            {securityTimeline.length} snapshots
                                        </span>
                                    </div>
                                    {securityTimeline.length === 0 ? (
                                        <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                            No security snapshots recorded yet.
                                        </div>
                                    ) : (
                                        <div className="max-h-80 overflow-y-auto">
                                            <table className="w-full text-left text-xs">
                                                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
                                                    <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                                        <th className="px-5 py-2.5">Observed At</th>
                                                        <th className="px-5 py-2.5 text-right">Failed</th>
                                                        <th className="px-5 py-2.5 text-right">Banned</th>
                                                        <th className="px-5 py-2.5">Detected Attacker IPs</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                                    {securityTimeline.map((probe) => {
                                                        const failedCount =
                                                            probe.metrics.ssh_auth_summary?.failed_recent ?? 0;
                                                        const bannedCount =
                                                            probe.metrics.fail2ban?.currently_banned ?? 0;
                                                        const sources =
                                                            probe.metrics.ssh_auth_summary?.failed_sources ?? [];
                                                        return (
                                                            <tr
                                                                key={probe.id}
                                                                className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                                            >
                                                                <td className="whitespace-nowrap px-5 py-2.5 text-slate-600 dark:text-slate-300">
                                                                    {formatObservedWib(probe.observed_at)}
                                                                </td>
                                                                <td className="px-5 py-2.5 text-right font-semibold text-amber-600 dark:text-amber-300">
                                                                    {failedCount}
                                                                </td>
                                                                <td className="px-5 py-2.5 text-right font-semibold text-rose-600 dark:text-rose-300">
                                                                    {bannedCount}
                                                                </td>
                                                                <td className="px-5 py-2.5 text-slate-700 dark:text-slate-200">
                                                                    {sources.length > 0 ? (
                                                                        <div className="flex flex-wrap gap-1">
                                                                            {sources.slice(0, 6).map((s) => (
                                                                                <span
                                                                                    key={s.ip}
                                                                                    className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300"
                                                                                >
                                                                                    {s.ip} ({s.attempts}x)
                                                                                </span>
                                                                            ))}
                                                                            {sources.length > 6 && (
                                                                                <span className="text-[11px] text-slate-400">
                                                                                    +{sources.length - 6} more
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    ) : (
                                                                        <span className="text-slate-400">—</span>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </section>
                            </div>
                        );
                    })()}

                {tab === 'domains' && (
                    <div className="space-y-6">
                        {domainSummaries.length === 0 ? (
                            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                                Belum ada ringkasan log domain (`web_domains`) dari collector server ini. Pasang
                                konfigurasi log vhost &amp; `sentinel-web-domains` di host target untuk mulai
                                mengumpulkan metrik per domain.
                            </div>
                        ) : (
                            <div className="grid gap-4 lg:grid-cols-2">
                                {domainSummaries.map((d) => {
                                    const loginOk = (d.loginPaths ?? []).reduce((acc, lp) => acc + (lp.ok ?? 0), 0);
                                    const loginFailed = (d.loginPaths ?? []).reduce(
                                        (acc, lp) => acc + (lp.failed ?? 0),
                                        0,
                                    );
                                    const maxSpark = Math.max(1, ...(d.sparkline24h ?? [0]));
                                    return (
                                        <div
                                            key={d.domain}
                                            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70"
                                        >
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <h3 className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                                            {d.domain}
                                                        </h3>
                                                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                                            {d.source}
                                                        </span>
                                                        {d.parseErrors > 0 && (
                                                            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                                                data tidak lengkap ({d.parseErrors})
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="mt-1 text-[11px] text-slate-400">
                                                        Update: {formatObservedWib(d.collectedAt)}
                                                    </div>
                                                </div>
                                                <Link
                                                    href={`/servers/${server.id}/domains/${encodeURIComponent(d.domain)}`}
                                                    className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                                                >
                                                    Detail →
                                                </Link>
                                            </div>

                                            <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                                                <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                                    <div className="text-[10px] uppercase text-slate-400">Requests</div>
                                                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                                        {d.requests}
                                                    </div>
                                                </div>
                                                <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                                    <div className="text-[10px] uppercase text-slate-400">4xx</div>
                                                    <div className="font-mono text-sm font-semibold text-amber-600 dark:text-amber-300">
                                                        {d.status4xx}
                                                    </div>
                                                </div>
                                                <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                                    <div className="text-[10px] uppercase text-slate-400">5xx</div>
                                                    <div className="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">
                                                        {d.status5xx}
                                                    </div>
                                                </div>
                                                <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                                    <div className="text-[10px] uppercase text-slate-400">
                                                        Login OK/Fail
                                                    </div>
                                                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                                        <span className="text-emerald-600 dark:text-emerald-300">
                                                            {loginOk}
                                                        </span>
                                                        /
                                                        <span className="text-rose-600 dark:text-rose-400">
                                                            {loginFailed}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>

                                            {d.sparkline24h && d.sparkline24h.length > 0 && (
                                                <div className="mt-3">
                                                    <div className="mb-1 text-[10px] uppercase text-slate-400">
                                                        Sparkline 24 jam (requests/window)
                                                    </div>
                                                    <div className="flex h-8 items-end gap-0.5">
                                                        {d.sparkline24h.map((val, idx) => (
                                                            <div
                                                                key={idx}
                                                                title={`${val} requests`}
                                                                style={{
                                                                    height: `${Math.max(10, Math.round((val / maxSpark) * 100))}%`,
                                                                }}
                                                                className="flex-1 rounded-t bg-sky-500/60"
                                                            />
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {d.topPaths && d.topPaths.length > 0 && (
                                                <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
                                                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                                        Top Accessed Paths:
                                                    </div>
                                                    {d.topPaths.map((tp, idx) => (
                                                        <div
                                                            key={idx}
                                                            className="flex items-center justify-between gap-2 text-xs"
                                                        >
                                                            <span className="truncate font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                                                {tp.path}
                                                            </span>
                                                            <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                                                {tp.count}×
                                                                {tp.status_4xx > 0 ? ` · ${tp.status_4xx} 4xx` : ''}
                                                                {tp.status_5xx > 0 ? ` · ${tp.status_5xx} 5xx` : ''}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}

                                            {d.topErrors && d.topErrors.length > 0 && (
                                                <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
                                                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                                        Top Errors:
                                                    </div>
                                                    {d.topErrors.map((err, idx) => (
                                                        <div
                                                            key={idx}
                                                            className="flex items-start justify-between gap-2 text-xs"
                                                        >
                                                            <span className="truncate font-mono text-[11px] text-rose-600 dark:text-rose-300">
                                                                {err.message}
                                                            </span>
                                                            <span className="shrink-0 rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-600 dark:text-rose-300">
                                                                {err.count}×
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Ingest Tokens (Fase 2 — Event Login &amp; Exception Laravel)
                                    </h3>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Endpoint: <code className="font-mono">POST /api/ingest/events</code> dengan
                                        header <code className="font-mono">X-Jaga-Server: {server.id}</code>,{' '}
                                        <code className="font-mono">X-Jaga-Timestamp</code>, dan{' '}
                                        <code className="font-mono">
                                            X-Jaga-Signature: HMAC_SHA256(sha256(secret), timestamp + &quot;.&quot; +
                                            body)
                                        </code>
                                        .
                                    </p>
                                </div>
                            </div>

                            {canManage && (
                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        if (!tokenName.trim() || creatingToken) return;
                                        setCreatingToken(true);
                                        router.post(
                                            `/servers/${server.id}/ingest-tokens`,
                                            { name: tokenName.trim() },
                                            {
                                                preserveScroll: true,
                                                onSuccess: () => setTokenName(''),
                                                onFinish: () => setCreatingToken(false),
                                            },
                                        );
                                    }}
                                    className="mt-4 flex flex-wrap gap-2"
                                >
                                    <input
                                        type="text"
                                        value={tokenName}
                                        onChange={(e) => setTokenName(e.target.value)}
                                        placeholder="Nama app/token (mis. aqiqahpro-prod)"
                                        className="min-w-[240px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                                    />
                                    <button
                                        type="submit"
                                        disabled={creatingToken || !tokenName.trim()}
                                        className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                                    >
                                        {creatingToken ? 'Membuat...' : '+ Buat Token Ingest'}
                                    </button>
                                </form>
                            )}

                            <div className="mt-4 overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                    <thead>
                                        <tr className="border-b border-slate-200 uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                            <th className="py-2 pr-3">Nama</th>
                                            <th className="py-2 pr-3">Status</th>
                                            <th className="py-2 pr-3">Terakhir Dipakai</th>
                                            <th className="py-2 pr-3">Dibuat</th>
                                            <th className="py-2 text-right">Aksi</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                        {ingestTokens.length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="py-4 text-center text-slate-500">
                                                    Belum ada ingest token untuk server ini.
                                                </td>
                                            </tr>
                                        ) : (
                                            ingestTokens.map((tok) => (
                                                <tr key={tok.id}>
                                                    <td className="py-2 pr-3 font-mono font-medium">{tok.name}</td>
                                                    <td className="py-2 pr-3">
                                                        <span
                                                            className={`rounded px-2 py-0.5 text-[11px] ${
                                                                tok.revokedAt
                                                                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                            }`}
                                                        >
                                                            {tok.revokedAt ? 'Revoked' : 'Active'}
                                                        </span>
                                                    </td>
                                                    <td className="py-2 pr-3 font-mono text-slate-500">
                                                        {tok.lastUsedAt ? formatObservedWib(tok.lastUsedAt) : '-'}
                                                    </td>
                                                    <td className="py-2 pr-3 font-mono text-slate-500">
                                                        {formatObservedWib(tok.createdAt)}
                                                    </td>
                                                    <td className="py-2 text-right">
                                                        {!tok.revokedAt && canManage ? (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    router.delete(
                                                                        `/servers/${server.id}/ingest-tokens/${tok.id}`,
                                                                        { preserveScroll: true },
                                                                    )
                                                                }
                                                                className="text-rose-600 hover:underline dark:text-rose-400"
                                                            >
                                                                Revoke
                                                            </button>
                                                        ) : (
                                                            '-'
                                                        )}
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                )}

                {tab === 'checks' && (
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Status</th>
                                    <th className="px-5 py-3">Reason</th>
                                    <th className="px-5 py-3">Duration</th>
                                    <th className="px-5 py-3">Evidence</th>
                                    <th className="px-5 py-3">Observed At</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {recentProbes.length === 0 ? (
                                    <tr>
                                        <td
                                            colSpan={5}
                                            className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                        >
                                            No probe results yet.
                                        </td>
                                    </tr>
                                ) : (
                                    recentProbes.map((probe) => (
                                        <tr key={probe.id}>
                                            <td className="px-5 py-3 font-mono text-xs font-semibold uppercase text-slate-900 dark:text-white">
                                                {probe.status}
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-rose-500 dark:text-rose-400">
                                                {probe.reason_code ?? '—'}
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                {probe.duration_ms} ms
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                {JSON.stringify(probe.sanitized_evidence)}
                                            </td>
                                            <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                {formatObservedWib(probe.observed_at)}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                )}

                {tab === 'endpoints' && (
                    <div className="space-y-6">
                        {canManage && (
                            <form
                                onSubmit={submitEndpoint}
                                className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-5"
                            >
                                <select
                                    value={endpointForm.data.endpoint_type}
                                    onChange={(e) => endpointForm.setData('endpoint_type', e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                >
                                    <option value="https">https</option>
                                    <option value="http">http</option>
                                    <option value="tls">tls</option>
                                    <option value="tcp">tcp</option>
                                </select>
                                <input
                                    type="text"
                                    required
                                    value={endpointForm.data.host}
                                    onChange={(e) => endpointForm.setData('host', e.target.value)}
                                    placeholder="example.com"
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="number"
                                    required
                                    value={endpointForm.data.port}
                                    onChange={(e) => endpointForm.setData('port', Number(e.target.value))}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="text"
                                    value={endpointForm.data.path}
                                    onChange={(e) => endpointForm.setData('path', e.target.value)}
                                    placeholder="/health"
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <button
                                    type="submit"
                                    disabled={endpointForm.processing}
                                    className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-600"
                                >
                                    Add Endpoint
                                </button>
                            </form>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            {endpoints.length === 0 ? (
                                <p className="text-sm text-slate-500 dark:text-slate-400">No endpoints configured.</p>
                            ) : (
                                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                                    {endpoints.map((ep) => (
                                        <li
                                            key={ep.id}
                                            className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                                        >
                                            <div className="flex items-center gap-2.5">
                                                <span className="font-mono text-slate-900 dark:text-white">
                                                    {ep.endpoint_type}://{ep.host}:{ep.port}
                                                    {ep.path ?? ''}
                                                </span>
                                                <span
                                                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-medium ${
                                                        ep.enabled
                                                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                                    }`}
                                                >
                                                    {ep.enabled ? 'Enabled' : 'Disabled'}
                                                </span>
                                            </div>
                                            {canManage && (
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleEndpoint(ep.id)}
                                                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                                    >
                                                        {ep.enabled ? 'Disable' : 'Enable'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => deleteEndpoint(ep.id)}
                                                        className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
                                                    >
                                                        Delete
                                                    </button>
                                                </div>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>
                )}

                {tab === 'maintenance' && (
                    <div className="space-y-6">
                        {canManageMaintenance && (
                            <form
                                onSubmit={submitMaintenance}
                                className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-3"
                            >
                                <input
                                    type="text"
                                    required
                                    value={maintenanceForm.data.reason}
                                    onChange={(e) => maintenanceForm.setData('reason', e.target.value)}
                                    placeholder="Maintenance reason (required)"
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="text"
                                    required
                                    value={maintenanceForm.data.starts_at}
                                    onChange={(e) => maintenanceForm.setData('starts_at', e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="text"
                                    required
                                    value={maintenanceForm.data.ends_at}
                                    onChange={(e) => maintenanceForm.setData('ends_at', e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <div className="md:col-span-3 flex justify-end">
                                    <button
                                        type="submit"
                                        disabled={maintenanceForm.processing}
                                        className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500"
                                    >
                                        Schedule Maintenance
                                    </button>
                                </div>
                            </form>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            {maintenanceWindows.length === 0 ? (
                                <p className="text-sm text-slate-500 dark:text-slate-400">
                                    No maintenance windows recorded.
                                </p>
                            ) : (
                                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                                    {maintenanceWindows.map((win) => (
                                        <li key={win.id} className="py-3 text-sm">
                                            <div className="font-medium text-slate-900 dark:text-white">
                                                {win.reason}
                                            </div>
                                            <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                {formatObservedWib(win.starts_at)} → {formatObservedWib(win.ends_at)}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>
                )}

                {tab === 'config' && (
                    <div className="space-y-6">
                        <form
                            onSubmit={submitUpdate}
                            className="grid gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-2"
                        >
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">
                                    Server Name (Label)
                                </label>
                                <input
                                    type="text"
                                    required
                                    disabled={!canManage}
                                    value={updateForm.data.label}
                                    onChange={(e) => updateForm.setData('label', e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                {updateForm.errors.label && (
                                    <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                        {updateForm.errors.label}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">Provider</label>
                                <input
                                    type="text"
                                    required
                                    disabled={!canManage}
                                    value={updateForm.data.provider}
                                    onChange={(e) => updateForm.setData('provider', e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                {updateForm.errors.provider && (
                                    <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                        {updateForm.errors.provider}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">
                                    Hostname / IP
                                </label>
                                <input
                                    type="text"
                                    required
                                    disabled={!canManage}
                                    value={updateForm.data.hostname}
                                    onChange={(e) => updateForm.setData('hostname', e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                {updateForm.errors.hostname && (
                                    <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                        {updateForm.errors.hostname}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">Environment</label>
                                <select
                                    disabled={!canManage}
                                    value={updateForm.data.environment}
                                    onChange={(e) => updateForm.setData('environment', e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                >
                                    <option value="production">production</option>
                                    <option value="staging">staging</option>
                                    <option value="development">development</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">
                                    Lifecycle Status
                                </label>
                                <select
                                    disabled={!canManage}
                                    value={updateForm.data.lifecycle_status}
                                    onChange={(e) =>
                                        updateForm.setData(
                                            'lifecycle_status',
                                            e.target.value as ServerItem['lifecycle_status'],
                                        )
                                    }
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                >
                                    <option value="active">active</option>
                                    <option value="maintenance">maintenance</option>
                                    <option value="retired">retired</option>
                                    <option value="unknown">unknown</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">
                                    Collector Method
                                </label>
                                <select
                                    disabled={!canManage}
                                    value={updateForm.data.collector_type}
                                    onChange={(e) => updateForm.setData('collector_type', e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                >
                                    <option value="ssh">ssh (read-only allowlist)</option>
                                    <option value="http_only">http_only</option>
                                    <option value="s3">s3 (object storage)</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400">
                                    Secret Reference (must use file://)
                                </label>
                                <input
                                    type="text"
                                    disabled={!canManage}
                                    value={updateForm.data.secret_reference}
                                    placeholder={
                                        updateForm.data.collector_type === 's3'
                                            ? 'file:///etc/jagaserver/secrets/idcloud-serverekauto.json'
                                            : 'file:///home/jagaserver/.ssh/id_ed25519_jagaserver'
                                    }
                                    onChange={(e) => updateForm.setData('secret_reference', e.target.value)}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                {updateForm.errors.secret_reference && (
                                    <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                        {updateForm.errors.secret_reference}
                                    </p>
                                )}
                            </div>
                            {updateForm.data.collector_type === 'ssh' && (
                                <>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">
                                            SSH Port
                                        </label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={65535}
                                            placeholder="22"
                                            disabled={!canManage}
                                            value={updateForm.data.ssh_port}
                                            onChange={(e) => updateForm.setData('ssh_port', e.target.value)}
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                        />
                                        {updateForm.errors.ssh_port && (
                                            <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                                {updateForm.errors.ssh_port}
                                            </p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">
                                            SSH User
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="sentinel_ro"
                                            disabled={!canManage}
                                            value={updateForm.data.ssh_user}
                                            onChange={(e) => updateForm.setData('ssh_user', e.target.value)}
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                        />
                                        {updateForm.errors.ssh_user && (
                                            <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                                {updateForm.errors.ssh_user}
                                            </p>
                                        )}
                                    </div>
                                </>
                            )}
                            {updateForm.data.collector_type === 's3' && (
                                <div className="md:col-span-2">
                                    <S3ConfigFields
                                        value={updateForm.data.s3_config}
                                        onChange={(next) => updateForm.setData('s3_config', next)}
                                        disabled={!canManage}
                                        error={(updateForm.errors as Record<string, string | undefined>).s3_config}
                                    />
                                </div>
                            )}
                            {canManage && (
                                <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
                                    <div className="text-xs">
                                        {updateForm.recentlySuccessful && (
                                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                                                ✓ Configuration saved.
                                            </span>
                                        )}
                                        {Object.keys(updateForm.errors).length > 0 && (
                                            <span className="font-medium text-rose-500 dark:text-rose-400">
                                                Failed to save: {Object.values(updateForm.errors).join(', ')}
                                            </span>
                                        )}
                                    </div>
                                    <button
                                        type="submit"
                                        disabled={updateForm.processing}
                                        className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                                    >
                                        {updateForm.processing ? 'Saving...' : 'Save Configuration'}
                                    </button>
                                </div>
                            )}
                        </form>

                        {canManage && (
                            <section className="rounded-xl border border-rose-200 bg-rose-50/60 p-6 dark:border-rose-900/60 dark:bg-rose-950/20">
                                <div className="flex flex-wrap items-start justify-between gap-4">
                                    <div>
                                        <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                                            Hapus Server
                                        </h3>
                                        <p className="mt-1 max-w-xl text-xs text-slate-600 dark:text-slate-400">
                                            Menghapus server beserta seluruh check, hasil probe, alert, endpoint, token
                                            ingest, dan riwayat domain-nya. Tindakan ini tidak bisa dibatalkan. Jika
                                            hanya ingin berhenti memantau, ubah Lifecycle Status menjadi{' '}
                                            <code>retired</code>.
                                        </p>
                                    </div>
                                    {!showDelete && (
                                        <button
                                            type="button"
                                            onClick={() => setShowDelete(true)}
                                            className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-300 dark:hover:bg-rose-950/40"
                                        >
                                            Hapus server…
                                        </button>
                                    )}
                                </div>
                                {showDelete && (
                                    <form onSubmit={submitDelete} className="mt-4 space-y-3">
                                        <label className="block text-xs text-slate-600 dark:text-slate-300">
                                            Ketik <span className="font-mono font-semibold">{server.label}</span> untuk
                                            konfirmasi
                                        </label>
                                        <input
                                            type="text"
                                            autoFocus
                                            value={deleteForm.data.confirm_label}
                                            onChange={(e) => deleteForm.setData('confirm_label', e.target.value)}
                                            className="w-full max-w-md rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-rose-800 dark:bg-slate-950 dark:text-white"
                                        />
                                        {deleteForm.errors.confirm_label && (
                                            <p className="text-xs text-rose-500 dark:text-rose-400">
                                                {deleteForm.errors.confirm_label}
                                            </p>
                                        )}
                                        <div className="flex gap-2">
                                            <button
                                                type="submit"
                                                disabled={
                                                    deleteForm.processing ||
                                                    deleteForm.data.confirm_label.trim() !== server.label
                                                }
                                                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                                            >
                                                {deleteForm.processing ? 'Menghapus...' : 'Hapus permanen'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowDelete(false);
                                                    deleteForm.reset();
                                                    deleteForm.clearErrors();
                                                }}
                                                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                            >
                                                Batal
                                            </button>
                                        </div>
                                    </form>
                                )}
                            </section>
                        )}
                    </div>
                )}
            </div>
        </AppLayout>
    );
}
