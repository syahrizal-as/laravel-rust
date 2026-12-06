import { Link } from '@inertiajs/react';
import { IpGeoBadge, type IpGeoMap } from '../components/IpGeoBadge';
import TablePagination, { usePagination } from '../components/TablePagination';
import { AreaTrendChart, GaugeRing, LiveRefreshBar } from '../components/TelemetryCharts';
import AppLayout from '../layouts/AppLayout';
import type { AlertItem } from '../types';

interface FleetSummary {
    total_servers: number;
    critical: number;
    unreachable: number;
    warning: number;
    healthy: number;
    open_alerts: number;
}

interface FleetServerCard {
    id: number;
    label: string;
    hostname: string;
    provider: string;
    lifecycle_status: string;
    overall_status: string;
    open_critical: number;
    open_warning: number;
    cpu_load_1m: number | null;
    ram_available_mb: number | null;
    ram_total_mb: number | null;
    disk_usage_pct: number | null;
    fail2ban_active: boolean | null;
    fail2ban_currently_banned: number | null;
    fail2ban_total_banned: number | null;
    fail2ban_banned_ips: string[];
    ssh_failed_recent: number | null;
    ssh_failed_sources: { ip: string; attempts: number }[];
    ssh_accepted_sources: string[];
    top_processes: { pid: number; user: string; command: string; cpu_percent: number; mem_percent: number }[];
    db_processes: {
        id: number;
        db_type: string;
        user: string;
        db: string | null;
        command: string;
        time_seconds: number;
        state: string | null;
        info: string | null;
    }[];
    last_observed_at: string | null;
}

interface TelemetryPoint {
    observed_at: string;
    cpu_load_1m: number | null;
    ram_used_pct: number | null;
    ssh_failed_recent: number | null;
    duration_ms: number;
}

interface DashboardDomainItem {
    serverId: number;
    serverLabel: string;
    domain: string;
    source: string;
    requests: number;
    status4xx: number;
    status5xx: number;
    loginOk: number;
    loginFailed: number;
    parseErrors: number;
    topError: string | null;
    collectedAt: string;
}

interface DashboardProps {
    fleetSummary: FleetSummary;
    servers: FleetServerCard[];
    criticalAlerts: AlertItem[];
    recentRecoveries: AlertItem[];
    telemetryHistory?: TelemetryPoint[];
    domainSummaries?: DashboardDomainItem[];
    ipGeo?: IpGeoMap;
}

const STATUS_STYLE: Record<string, string> = {
    CRITICAL: 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
    UNREACHABLE: 'border-rose-500/40 bg-rose-500/20 text-rose-700 dark:text-rose-200',
    WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
    MAINTENANCE: 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300',
    HEALTHY: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    UNKNOWN:
        'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300',
};

function formatObservedWib(raw: string | null): string {
    if (!raw) return 'N/A';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    })} WIB`;
}

export default function Dashboard({
    fleetSummary,
    servers,
    criticalAlerts,
    recentRecoveries,
    telemetryHistory = [],
    domainSummaries = [],
    ipGeo = {},
}: DashboardProps) {
    const domainsPagination = usePagination(domainSummaries, 10);
    const cpuPoints = telemetryHistory.filter((p) => p.cpu_load_1m !== null);
    const cpuSeries = cpuPoints.map((p) => p.cpu_load_1m!);
    const cpuLabels = cpuPoints.map((p) => p.observed_at);

    const ramPoints = telemetryHistory.filter((p) => p.ram_used_pct !== null);
    const ramSeries = ramPoints.map((p) => p.ram_used_pct!);
    const ramLabels = ramPoints.map((p) => p.observed_at);

    const sshFailedPoints = telemetryHistory.filter((p) => p.ssh_failed_recent !== null);
    const sshFailedSeries = sshFailedPoints.map((p) => p.ssh_failed_recent!);
    const sshFailedLabels = sshFailedPoints.map((p) => p.observed_at);

    const healthyPct =
        fleetSummary.total_servers > 0 ? (fleetSummary.healthy / fleetSummary.total_servers) * 100 : null;

    const failedByIp = new Map<
        string,
        {
            ip: string;
            totalAttempts: number;
            banned: boolean;
            servers: { id: number; label: string; attempts: number }[];
        }
    >();
    const acceptedByIp = new Map<string, { ip: string; servers: { id: number; label: string }[] }>();
    let totalFailedAttempts = 0;

    for (const srv of servers) {
        totalFailedAttempts += srv.ssh_failed_recent ?? 0;
        const bannedSet = new Set(srv.fail2ban_banned_ips ?? []);

        for (const src of srv.ssh_failed_sources ?? []) {
            const existing = failedByIp.get(src.ip) ?? {
                ip: src.ip,
                totalAttempts: 0,
                banned: false,
                servers: [],
            };
            existing.totalAttempts += src.attempts;
            if (bannedSet.has(src.ip)) {
                existing.banned = true;
            }
            existing.servers.push({ id: srv.id, label: srv.label, attempts: src.attempts });
            failedByIp.set(src.ip, existing);
        }

        for (const ip of srv.fail2ban_banned_ips ?? []) {
            const existing = failedByIp.get(ip) ?? { ip, totalAttempts: 0, banned: true, servers: [] };
            existing.banned = true;
            if (!existing.servers.some((s) => s.id === srv.id)) {
                existing.servers.push({ id: srv.id, label: srv.label, attempts: 0 });
            }
            failedByIp.set(ip, existing);
        }

        for (const ip of srv.ssh_accepted_sources ?? []) {
            const existing = acceptedByIp.get(ip) ?? { ip, servers: [] };
            existing.servers.push({ id: srv.id, label: srv.label });
            acceptedByIp.set(ip, existing);
        }
    }

    const sortedFailedIps = [...failedByIp.values()].sort(
        (a, b) => b.totalAttempts - a.totalAttempts || a.ip.localeCompare(b.ip),
    );
    const sortedAcceptedIps = [...acceptedByIp.values()].sort((a, b) => a.ip.localeCompare(b.ip));

    const heaviestProcesses = servers
        .flatMap((srv) =>
            (srv.top_processes ?? []).map((p) => ({
                serverId: srv.id,
                serverLabel: srv.label,
                observedAt: srv.last_observed_at,
                ...p,
            })),
        )
        .sort((a, b) => b.cpu_percent - a.cpu_percent || b.mem_percent - a.mem_percent)
        .slice(0, 10);

    const activeDbQueries = servers
        .flatMap((srv) =>
            (srv.db_processes ?? []).map((q) => ({
                serverId: srv.id,
                serverLabel: srv.label,
                observedAt: srv.last_observed_at,
                ...q,
            })),
        )
        .sort((a, b) => {
            const aDaemon = a.command === 'Daemon' ? 1 : 0;
            const bDaemon = b.command === 'Daemon' ? 1 : 0;
            return aDaemon - bDaemon || b.time_seconds - a.time_seconds;
        })
        .slice(0, 10);

    return (
        <AppLayout title="Fleet Dashboard">
            <div className="space-y-6">
                <LiveRefreshBar intervalSeconds={10} label="Fleet Live Monitor" />

                <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                    <GaugeRing
                        label="Fleet Health"
                        percent={healthyPct}
                        detail={`${fleetSummary.healthy} / ${fleetSummary.total_servers} healthy`}
                        higherIsBetter
                    />
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Active Fleet</div>
                        <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">
                            {fleetSummary.total_servers}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">Non-retired hosts</div>
                    </div>
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4">
                        <div className="text-xs text-rose-700 dark:text-rose-300">Critical / Unreachable</div>
                        <div className="mt-2 text-2xl font-semibold text-rose-800 dark:text-rose-200">
                            {fleetSummary.critical + fleetSummary.unreachable}
                        </div>
                        <div className="mt-1 text-[11px] text-rose-600/80 dark:text-rose-300/70">Immediate triage</div>
                    </div>
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
                        <div className="text-xs text-amber-700 dark:text-amber-300">Warning</div>
                        <div className="mt-2 text-2xl font-semibold text-amber-800 dark:text-amber-200">
                            {fleetSummary.warning}
                        </div>
                        <div className="mt-1 text-[11px] text-amber-600/80 dark:text-amber-300/70">
                            Degraded or drift
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Open Alerts</div>
                        <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">
                            {fleetSummary.open_alerts}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">Deduplicated incidents</div>
                    </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                Web Domains (Ringkasan Log)
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Ringkasan request, 4xx/5xx, login hits, dan error terbaru per domain (24 jam terakhir)
                            </p>
                        </div>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {domainSummaries.length} domain(s)
                        </span>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Domain</th>
                                    <th className="px-4 py-3">Server</th>
                                    <th className="px-4 py-3">Req</th>
                                    <th className="px-4 py-3">4xx</th>
                                    <th className="px-4 py-3">5xx</th>
                                    <th className="px-4 py-3">Login OK/Fail</th>
                                    <th className="px-4 py-3">Top Error</th>
                                    <th className="px-4 py-3 text-right">Updated</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {domainsPagination.paginatedItems.length === 0 ? (
                                    <tr>
                                        <td colSpan={8} className="px-5 py-6 text-center text-slate-500">
                                            Belum ada ringkasan log domain (`web_domains`).
                                        </td>
                                    </tr>
                                ) : (
                                    domainsPagination.paginatedItems.map((d) => (
                                        <tr
                                            key={`${d.serverId}-${d.domain}`}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                            <td className="px-5 py-3 font-mono font-semibold text-slate-900 dark:text-white">
                                                <Link
                                                    href={`/servers/${d.serverId}/domains/${encodeURIComponent(d.domain)}`}
                                                    className="text-sky-600 hover:underline dark:text-sky-300"
                                                >
                                                    {d.domain}
                                                </Link>
                                                {d.parseErrors > 0 && (
                                                    <span className="ml-2 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-normal text-amber-700 dark:text-amber-300">
                                                        incomplete
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                                                {d.serverLabel}
                                            </td>
                                            <td className="px-4 py-3 font-mono">{d.requests}</td>
                                            <td className="px-4 py-3 font-mono text-amber-600 dark:text-amber-300">
                                                {d.status4xx}
                                            </td>
                                            <td className="px-4 py-3 font-mono font-semibold text-rose-600 dark:text-rose-400">
                                                {d.status5xx}
                                            </td>
                                            <td className="px-4 py-3 font-mono">
                                                <span className="text-emerald-600 dark:text-emerald-300">
                                                    {d.loginOk}
                                                </span>
                                                /
                                                <span className="text-rose-600 dark:text-rose-400">
                                                    {d.loginFailed}
                                                </span>
                                            </td>
                                            <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-rose-600 dark:text-rose-300">
                                                {d.topError ?? '-'}
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-slate-500">
                                                {formatObservedWib(d.collectedAt)}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={domainSummaries.length}
                        page={domainsPagination.page}
                        pageSize={domainsPagination.pageSize}
                        onPageChange={domainsPagination.setPage}
                        onPageSizeChange={domainsPagination.setPageSize}
                    />
                </section>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Fail2ban SSH</h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Active banned IPs and cumulative bans per server
                            </p>
                        </div>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {servers.reduce((acc, s) => acc + (s.fail2ban_currently_banned ?? 0), 0)} IP aktif
                        </span>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {servers.length === 0 ? (
                            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                No active servers registered.
                            </div>
                        ) : (
                            servers.map((srv) => {
                                const activeCount = srv.fail2ban_currently_banned ?? srv.fail2ban_banned_ips.length;
                                const totalBanned = srv.fail2ban_total_banned;

                                return (
                                    <div key={srv.id} className="px-5 py-3 text-xs">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <Link
                                                    href={`/servers/${srv.id}`}
                                                    className="font-semibold text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-300"
                                                >
                                                    {srv.label}
                                                </Link>
                                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                                    — {activeCount} IP aktif
                                                    {totalBanned !== null ? ` · ${totalBanned} ban kumulatif` : ''}
                                                </span>
                                            </div>
                                            {srv.fail2ban_active === null ? (
                                                <span className="font-mono text-[11px] text-slate-400">N/A</span>
                                            ) : activeCount === 0 ? (
                                                <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                                    CLEAN
                                                </span>
                                            ) : (
                                                <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                                    {activeCount} BANNED
                                                </span>
                                            )}
                                        </div>
                                        {srv.fail2ban_banned_ips.length > 0 && (
                                            <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono">
                                                {srv.fail2ban_banned_ips.map((ip) => (
                                                    <span
                                                        key={ip}
                                                        className="inline-flex items-center gap-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-700 dark:text-rose-300"
                                                    >
                                                        <span>{ip}</span>
                                                        <IpGeoBadge geo={ipGeo[ip]} />
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-3">
                    <AreaTrendChart
                        title="Fleet CPU Load (1m)"
                        subtitle="Recent 24 collector snapshots"
                        values={cpuSeries}
                        labels={cpuLabels}
                        color="emerald"
                    />
                    <AreaTrendChart
                        title="Fleet Memory Utilization"
                        subtitle="Percentage of RAM used"
                        values={ramSeries}
                        labels={ramLabels}
                        unit="%"
                        color="sky"
                        maxScale={100}
                    />
                    <AreaTrendChart
                        title="Fleet SSH Failed Attempts"
                        subtitle="Recent failed logins across snapshots"
                        values={sshFailedSeries}
                        labels={sshFailedLabels}
                        color="amber"
                    />
                </section>

                {criticalAlerts.length > 0 && (
                    <section className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 dark:bg-rose-950/30">
                        <h2 className="text-sm font-semibold text-rose-800 dark:text-rose-200">
                            Critical Alerts Requiring Attention
                        </h2>
                        <ul className="mt-3 divide-y divide-rose-500/20">
                            {criticalAlerts.map((alert) => (
                                <li key={alert.id} className="flex items-center justify-between py-2.5 text-sm">
                                    <div>
                                        <Link
                                            href={`/alerts/${alert.id}`}
                                            className="font-medium text-slate-900 hover:text-rose-600 dark:text-white dark:hover:text-rose-200"
                                        >
                                            {alert.title}
                                        </Link>
                                        <span className="ml-2 font-mono text-xs text-rose-600 dark:text-rose-300">
                                            ({alert.reason_code}) · x{alert.occurrence_count}
                                        </span>
                                    </div>
                                    <span className="font-mono text-xs uppercase text-rose-600 dark:text-rose-300">
                                        {alert.state}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Server Fleet Status</h2>
                        <Link
                            href="/servers"
                            className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                        >
                            Manage Inventory →
                        </Link>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Server</th>
                                    <th className="px-5 py-3">Status</th>
                                    <th className="px-5 py-3">CPU (1m)</th>
                                    <th className="px-5 py-3">RAM Used</th>
                                    <th className="px-5 py-3">Disk</th>
                                    <th className="px-5 py-3">Fail2ban</th>
                                    <th className="px-5 py-3">Last Collection</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {servers.length === 0 ? (
                                    <tr>
                                        <td
                                            colSpan={7}
                                            className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                        >
                                            No active servers registered.
                                        </td>
                                    </tr>
                                ) : (
                                    servers.map((srv) => {
                                        const ramPct =
                                            srv.ram_total_mb && srv.ram_available_mb !== null
                                                ? Math.round(
                                                      ((srv.ram_total_mb - srv.ram_available_mb) / srv.ram_total_mb) *
                                                          100,
                                                  )
                                                : null;

                                        return (
                                            <tr key={srv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                <td className="px-5 py-3">
                                                    <Link
                                                        href={`/servers/${srv.id}`}
                                                        className="font-medium text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-300"
                                                    >
                                                        {srv.label}
                                                    </Link>
                                                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                                        {srv.hostname}
                                                    </div>
                                                </td>
                                                <td className="px-5 py-3">
                                                    <span
                                                        className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${
                                                            STATUS_STYLE[srv.overall_status] ?? STATUS_STYLE.UNKNOWN
                                                        }`}
                                                    >
                                                        {srv.overall_status}
                                                    </span>
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-200">
                                                    {srv.cpu_load_1m !== null ? srv.cpu_load_1m.toFixed(2) : 'N/A'}
                                                </td>
                                                <td className="px-5 py-3">
                                                    {ramPct !== null ? (
                                                        <div className="w-28">
                                                            <div className="flex justify-between font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                                                <span>{ramPct}%</span>
                                                                <span>{srv.ram_total_mb}M</span>
                                                            </div>
                                                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                                                <div
                                                                    className={`h-full rounded-full ${
                                                                        ramPct >= 90
                                                                            ? 'bg-rose-500'
                                                                            : ramPct >= 75
                                                                              ? 'bg-amber-500'
                                                                              : 'bg-emerald-500'
                                                                    }`}
                                                                    style={{ width: `${ramPct}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <span className="font-mono text-xs text-slate-400">N/A</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-200">
                                                    {srv.disk_usage_pct !== null ? `${srv.disk_usage_pct}%` : 'N/A'}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs">
                                                    {srv.fail2ban_active === null ? (
                                                        <span className="text-slate-400">N/A</span>
                                                    ) : srv.fail2ban_active ? (
                                                        <span className="text-emerald-600 dark:text-emerald-400">
                                                            ACTIVE
                                                        </span>
                                                    ) : (
                                                        <span className="text-amber-600 dark:text-amber-400">
                                                            INACTIVE
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                    {srv.last_observed_at
                                                        ? formatObservedWib(srv.last_observed_at)
                                                        : 'No telemetry yet'}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                Web Domains (Ringkasan Log)
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Ringkasan request, 4xx/5xx, login hits, dan error terbaru per domain (24 jam terakhir)
                            </p>
                        </div>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {domainSummaries.length} domain(s)
                        </span>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Domain</th>
                                    <th className="px-4 py-3">Server</th>
                                    <th className="px-4 py-3">Req</th>
                                    <th className="px-4 py-3">4xx</th>
                                    <th className="px-4 py-3">5xx</th>
                                    <th className="px-4 py-3">Login OK/Fail</th>
                                    <th className="px-4 py-3">Top Error</th>
                                    <th className="px-4 py-3 text-right">Updated</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {domainsPagination.paginatedItems.length === 0 ? (
                                    <tr>
                                        <td colSpan={8} className="px-5 py-6 text-center text-slate-500">
                                            Belum ada ringkasan log domain (`web_domains`).
                                        </td>
                                    </tr>
                                ) : (
                                    domainsPagination.paginatedItems.map((d) => (
                                        <tr
                                            key={`${d.serverId}-${d.domain}`}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                            <td className="px-5 py-3 font-mono font-semibold text-slate-900 dark:text-white">
                                                <Link
                                                    href={`/servers/${d.serverId}/domains/${encodeURIComponent(d.domain)}`}
                                                    className="text-sky-600 hover:underline dark:text-sky-300"
                                                >
                                                    {d.domain}
                                                </Link>
                                                {d.parseErrors > 0 && (
                                                    <span className="ml-2 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-normal text-amber-700 dark:text-amber-300">
                                                        incomplete
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                                                {d.serverLabel}
                                            </td>
                                            <td className="px-4 py-3 font-mono">{d.requests}</td>
                                            <td className="px-4 py-3 font-mono text-amber-600 dark:text-amber-300">
                                                {d.status4xx}
                                            </td>
                                            <td className="px-4 py-3 font-mono font-semibold text-rose-600 dark:text-rose-400">
                                                {d.status5xx}
                                            </td>
                                            <td className="px-4 py-3 font-mono">
                                                <span className="text-emerald-600 dark:text-emerald-300">
                                                    {d.loginOk}
                                                </span>
                                                /
                                                <span className="text-rose-600 dark:text-rose-400">
                                                    {d.loginFailed}
                                                </span>
                                            </td>
                                            <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-rose-600 dark:text-rose-300">
                                                {d.topError ?? '-'}
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-slate-500">
                                                {formatObservedWib(d.collectedAt)}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={domainSummaries.length}
                        page={domainsPagination.page}
                        pageSize={domainsPagination.pageSize}
                        onPageChange={domainsPagination.setPage}
                        onPageSizeChange={domainsPagination.setPageSize}
                    />
                </section>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Fail2ban SSH</h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Active banned IPs and cumulative bans per server
                            </p>
                        </div>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {servers.reduce((acc, s) => acc + (s.fail2ban_currently_banned ?? 0), 0)} IP aktif
                        </span>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {servers.length === 0 ? (
                            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                No active servers registered.
                            </div>
                        ) : (
                            servers.map((srv) => {
                                const activeCount = srv.fail2ban_currently_banned ?? srv.fail2ban_banned_ips.length;
                                const totalBanned = srv.fail2ban_total_banned;

                                return (
                                    <div key={srv.id} className="px-5 py-3 text-xs">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <Link
                                                    href={`/servers/${srv.id}`}
                                                    className="font-semibold text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-300"
                                                >
                                                    {srv.label}
                                                </Link>
                                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                                    — {activeCount} IP aktif
                                                    {totalBanned !== null ? ` · ${totalBanned} ban kumulatif` : ''}
                                                </span>
                                            </div>
                                            {srv.fail2ban_active === null ? (
                                                <span className="font-mono text-[11px] text-slate-400">N/A</span>
                                            ) : activeCount === 0 ? (
                                                <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                                    CLEAN
                                                </span>
                                            ) : (
                                                <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                                    {activeCount} BANNED
                                                </span>
                                            )}
                                        </div>
                                        {srv.fail2ban_banned_ips.length > 0 && (
                                            <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono">
                                                {srv.fail2ban_banned_ips.map((ip) => (
                                                    <span
                                                        key={ip}
                                                        className="inline-flex items-center gap-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-700 dark:text-rose-300"
                                                    >
                                                        <span>{ip}</span>
                                                        <IpGeoBadge geo={ipGeo[ip]} />
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    SSH Accepted IPs
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Source IPs with successful SSH logins across fleet
                                </p>
                            </div>
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                {sortedAcceptedIps.length} IPs
                            </span>
                        </div>
                        {sortedAcceptedIps.length === 0 ? (
                            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                No accepted SSH logins recorded in recent snapshots.
                            </div>
                        ) : (
                            <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/70">
                                {sortedAcceptedIps.map((entry) => (
                                    <div
                                        key={entry.ip}
                                        className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"
                                    >
                                        <span className="inline-flex items-center gap-2 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                                            <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                            <span>{entry.ip}</span>
                                            <IpGeoBadge geo={ipGeo[entry.ip]} />
                                        </span>
                                        <div className="flex flex-wrap justify-end gap-1.5">
                                            {entry.servers.map((s) => (
                                                <Link
                                                    key={s.id}
                                                    href={`/servers/${s.id}`}
                                                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-sky-500/40 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-sky-300"
                                                >
                                                    {s.label}
                                                </Link>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    SSH Failed / Attacker IPs
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Recent failed SSH authentication sources across fleet
                                </p>
                            </div>
                            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                                {totalFailedAttempts} attempts
                            </span>
                        </div>
                        {sortedFailedIps.length === 0 ? (
                            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                                {totalFailedAttempts > 0
                                    ? `${totalFailedAttempts} failed attempts recorded, but per-IP breakdown is not available in current snapshots.`
                                    : 'No failed SSH attempts recorded in recent snapshots.'}
                            </div>
                        ) : (
                            <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/70">
                                {sortedFailedIps.map((entry) => (
                                    <div
                                        key={entry.ip}
                                        className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"
                                    >
                                        <div className="flex items-center gap-2">
                                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                                {entry.ip}
                                            </span>
                                            <IpGeoBadge geo={ipGeo[entry.ip]} />
                                            {entry.totalAttempts > 0 && (
                                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                                    {entry.totalAttempts}x
                                                </span>
                                            )}
                                            {entry.banned && (
                                                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                                    BANNED
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex flex-wrap justify-end gap-1.5">
                                            {entry.servers.map((s) => (
                                                <Link
                                                    key={s.id}
                                                    href={`/servers/${s.id}`}
                                                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-amber-500/40 hover:text-amber-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-amber-300"
                                                >
                                                    {s.label}
                                                    {s.attempts > 0 ? ` (${s.attempts}x)` : ''}
                                                </Link>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                Heaviest Processes Across Fleet
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Top CPU & memory consumers from latest SSH snapshots
                            </p>
                        </div>
                        <span className="font-mono text-xs text-slate-400">{heaviestProcesses.length} shown</span>
                    </div>
                    {heaviestProcesses.length === 0 ? (
                        <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                            No process telemetry yet (update remote collector from{' '}
                            <code>ops/collector/sentinel-collector</code>).
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                        <th className="px-5 py-2.5">Server</th>
                                        <th className="px-5 py-2.5">Command</th>
                                        <th className="px-5 py-2.5">User</th>
                                        <th className="px-5 py-2.5 text-right">CPU %</th>
                                        <th className="px-5 py-2.5 text-right">RAM %</th>
                                        <th className="px-5 py-2.5 text-right">Observed</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                    {heaviestProcesses.map((proc) => (
                                        <tr
                                            key={`${proc.serverId}-${proc.pid}-${proc.command}`}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                            <td className="px-5 py-2.5 font-sans">
                                                <Link
                                                    href={`/servers/${proc.serverId}`}
                                                    className="font-medium text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-300"
                                                >
                                                    {proc.serverLabel}
                                                </Link>
                                            </td>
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
                                            <td className="whitespace-nowrap px-5 py-2.5 text-right text-[11px] text-slate-400">
                                                {formatObservedWib(proc.observedAt)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>

                {activeDbQueries.length > 0 && (
                    <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Active DB Queries (SHOW PROCESSLIST)
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Longest-running non-sleep queries across fleet
                                </p>
                            </div>
                            <span className="font-mono text-xs text-amber-600 dark:text-amber-300">
                                {activeDbQueries.length} active
                            </span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                        <th className="px-5 py-2.5">Server</th>
                                        <th className="px-5 py-2.5">DB</th>
                                        <th className="px-5 py-2.5">User</th>
                                        <th className="px-5 py-2.5 text-right">Time</th>
                                        <th className="px-5 py-2.5">Query</th>
                                        <th className="px-5 py-2.5 text-right">Observed</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800/70">
                                    {activeDbQueries.map((q) => (
                                        <tr
                                            key={`${q.serverId}-${q.id}`}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                        >
                                            <td className="px-5 py-2.5 font-sans">
                                                <Link
                                                    href={`/servers/${q.serverId}`}
                                                    className="font-medium text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-300"
                                                >
                                                    {q.serverLabel}
                                                </Link>
                                            </td>
                                            <td className="px-5 py-2.5 text-slate-900 dark:text-white">
                                                {q.db ?? '—'}
                                            </td>
                                            <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">{q.user}</td>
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
                                            <td className="max-w-md truncate px-5 py-2.5 text-slate-700 dark:text-slate-200">
                                                {q.info ?? '—'}
                                            </td>
                                            <td className="whitespace-nowrap px-5 py-2.5 text-right text-[11px] text-slate-400">
                                                {formatObservedWib(q.observedAt)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                )}

                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Recoveries</h2>
                    {recentRecoveries.length === 0 ? (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">No recent recoveries.</p>
                    ) : (
                        <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                            {recentRecoveries.map((alert) => (
                                <li key={alert.id} className="flex items-center justify-between py-2 text-xs">
                                    <Link
                                        href={`/alerts/${alert.id}`}
                                        className="text-emerald-600 hover:underline dark:text-emerald-300"
                                    >
                                        {alert.title}
                                    </Link>
                                    <span className="font-mono text-slate-500 dark:text-slate-400">
                                        {formatObservedWib(alert.resolved_at)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </div>
        </AppLayout>
    );
}
