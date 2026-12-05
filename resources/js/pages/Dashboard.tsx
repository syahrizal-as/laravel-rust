import { Link } from '@inertiajs/react';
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
    last_observed_at: string | null;
}

interface TelemetryPoint {
    observed_at: string;
    cpu_load_1m: number | null;
    ram_used_pct: number | null;
    duration_ms: number;
}

interface DashboardProps {
    fleetSummary: FleetSummary;
    servers: FleetServerCard[];
    criticalAlerts: AlertItem[];
    recentRecoveries: AlertItem[];
    telemetryHistory?: TelemetryPoint[];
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

export default function Dashboard({
    fleetSummary,
    servers,
    criticalAlerts,
    recentRecoveries,
    telemetryHistory = [],
}: DashboardProps) {
    const cpuSeries = telemetryHistory.map((p) => p.cpu_load_1m).filter((v): v is number => v !== null);
    const ramSeries = telemetryHistory.map((p) => p.ram_used_pct).filter((v): v is number => v !== null);

    const healthyPct =
        fleetSummary.total_servers > 0 ? (fleetSummary.healthy / fleetSummary.total_servers) * 100 : null;

    return (
        <AppLayout title="Fleet Dashboard">
            <div className="space-y-6">
                <LiveRefreshBar intervalSeconds={10} label="Fleet Live Monitor" />

                <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                    <GaugeRing
                        label="Fleet Health"
                        percent={healthyPct}
                        detail={`${fleetSummary.healthy} / ${fleetSummary.total_servers} healthy`}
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

                <section className="grid gap-6 lg:grid-cols-2">
                    <AreaTrendChart
                        title="Fleet CPU Load (1m)"
                        subtitle="Recent 24 collector snapshots"
                        values={cpuSeries}
                        color="emerald"
                    />
                    <AreaTrendChart
                        title="Fleet Memory Utilization"
                        subtitle="Percentage of RAM used"
                        values={ramSeries}
                        unit="%"
                        color="sky"
                        maxScale={100}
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
                            className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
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
                                                        className="font-medium text-slate-900 hover:text-emerald-600 dark:text-white dark:hover:text-emerald-300"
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
                                                <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                    {srv.last_observed_at ?? 'No telemetry yet'}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>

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
                                        {alert.resolved_at}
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
