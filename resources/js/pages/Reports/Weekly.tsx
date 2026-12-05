import { Link } from '@inertiajs/react';
import { AreaTrendChart } from '../../components/TelemetryCharts';
import AppLayout from '../../layouts/AppLayout';

interface WeeklyServerRow {
    server_id: number;
    label: string;
    hostname: string;
    lifecycle_status: string;
    probes_7d: number;
    probes_success_7d: number;
    probes_failed_7d: number;
    coverage_percent_7d: number | null;
    avg_cpu_load_1m: number | null;
    avg_ram_used_pct: number | null;
    latest_disk_pct: number | null;
    alerts_opened_7d: number;
    alerts_resolved_7d: number;
    fail2ban_snapshot: string;
    fail2ban_cumulative_since_start: number | null;
    fail2ban_banned_ips: string[];
    ssh_failed_sources: { ip: string; attempts: number }[];
}

interface CloudflareDailyPoint {
    date: string;
    requests: number;
    threats_flagged: number;
}

interface CloudflareSummary {
    zone_id: string;
    available: boolean;
    requests_total: number | null;
    cached_requests: number | null;
    threats_flagged: number | null;
    bandwidth_mb: number | null;
    daily: CloudflareDailyPoint[];
    reason_code: string | null;
    error_detail: string | null;
}

interface WeeklyReportProps {
    report: {
        window_days: number;
        generated_at: string;
        servers: WeeklyServerRow[];
        cloudflare: CloudflareSummary | null;
    };
}

export default function WeeklyReport({ report }: WeeklyReportProps) {
    const cf = report.cloudflare;
    const cacheRate =
        cf && cf.requests_total && cf.cached_requests !== null && cf.requests_total > 0
            ? ((cf.cached_requests / cf.requests_total) * 100).toFixed(1)
            : null;

    return (
        <AppLayout title="Weekly Report (7-Day Window)">
            <div className="space-y-6">
                <div className="rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-600 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:shadow-none">
                    <div>
                        Window:{' '}
                        <strong className="text-slate-900 dark:text-white">Last {report.window_days} days</strong> ·
                        Generated at{' '}
                        <span className="font-mono text-emerald-600 dark:text-emerald-300">{report.generated_at}</span>
                    </div>
                    <p className="mt-1 text-slate-500 dark:text-slate-400">
                        Fail2ban total banned is a cumulative counter since service start (not a 7-day window metric).
                        Cloudflare threats represent requests flagged by edge rules, not confirmed compromises.
                    </p>
                </div>

                {cf && (
                    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                Cloudflare Edge Summary (Zone {cf.zone_id})
                            </h2>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                7-Day GraphQL Analytics
                            </span>
                        </div>

                        {cf.available ? (
                            <div className="mt-4 space-y-5">
                                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            Requests Total (7d)
                                        </div>
                                        <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white">
                                            {cf.requests_total?.toLocaleString() ?? 'N/A'}
                                        </div>
                                    </div>
                                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            Edge Cache Ratio
                                        </div>
                                        <div className="mt-1 font-mono text-xl font-semibold text-emerald-600 dark:text-emerald-400">
                                            {cacheRate ? `${cacheRate}%` : 'N/A'}
                                        </div>
                                    </div>
                                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            Bandwidth Served
                                        </div>
                                        <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white">
                                            {cf.bandwidth_mb !== null ? `${cf.bandwidth_mb.toFixed(1)} MB` : 'N/A'}
                                        </div>
                                    </div>
                                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            Threats Flagged (7d)
                                        </div>
                                        <div className="mt-1 font-mono text-xl font-semibold text-amber-600 dark:text-amber-300">
                                            {cf.threats_flagged?.toLocaleString() ?? 'N/A'}
                                        </div>
                                    </div>
                                </div>

                                {cf.daily.length > 0 && (
                                    <div className="grid gap-4 lg:grid-cols-2">
                                        <AreaTrendChart
                                            title="Daily Edge Requests"
                                            values={cf.daily.map((d) => d.requests)}
                                            color="sky"
                                        />
                                        <AreaTrendChart
                                            title="Daily Threats Flagged"
                                            values={cf.daily.map((d) => d.threats_flagged)}
                                            color="amber"
                                        />
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-300">
                                <div className="font-semibold">
                                    Cloudflare telemetry unavailable ({cf.reason_code ?? 'UNKNOWN'})
                                </div>
                                {cf.error_detail && (
                                    <div className="mt-1 font-mono text-[11px] opacity-90">{cf.error_detail}</div>
                                )}
                            </div>
                        )}
                    </section>
                )}

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Server Fleet 7-Day Summary
                        </h2>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Server</th>
                                    <th className="px-5 py-3">Coverage (7d)</th>
                                    <th className="px-5 py-3">Avg CPU / RAM / Disk</th>
                                    <th className="px-5 py-3">Alerts (Open / Res)</th>
                                    <th className="px-5 py-3">Fail2ban Snapshot</th>
                                    <th className="px-5 py-3">Fail2ban Cumulative</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {report.servers.map((row) => (
                                    <tr key={row.server_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                        <td className="px-5 py-3">
                                            <Link
                                                href={`/servers/${row.server_id}`}
                                                className="font-medium text-slate-900 hover:text-emerald-600 dark:text-white dark:hover:text-emerald-300"
                                            >
                                                {row.label}
                                            </Link>
                                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                {row.hostname} · {row.lifecycle_status}
                                            </div>
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs">
                                            {row.coverage_percent_7d !== null ? (
                                                <div>
                                                    <span className="font-semibold text-emerald-600 dark:text-emerald-300">
                                                        {row.coverage_percent_7d.toFixed(1)}%
                                                    </span>
                                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                                        {row.probes_success_7d} ok / {row.probes_failed_7d} fail
                                                    </div>
                                                </div>
                                            ) : (
                                                <span className="text-slate-400">N/A</span>
                                            )}
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-200">
                                            <div>
                                                CPU:{' '}
                                                {row.avg_cpu_load_1m !== null ? row.avg_cpu_load_1m.toFixed(2) : 'N/A'}
                                            </div>
                                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                                RAM:{' '}
                                                {row.avg_ram_used_pct !== null
                                                    ? `${row.avg_ram_used_pct.toFixed(1)}%`
                                                    : 'N/A'}{' '}
                                                · Disk:{' '}
                                                {row.latest_disk_pct !== null ? `${row.latest_disk_pct}%` : 'N/A'}
                                            </div>
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-200">
                                            {row.alerts_opened_7d} / {row.alerts_resolved_7d}
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                            <div className="uppercase">{row.fail2ban_snapshot}</div>
                                            {row.fail2ban_banned_ips.length > 0 && (
                                                <div className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                                                    Banned: {row.fail2ban_banned_ips.join(', ')}
                                                </div>
                                            )}
                                            {row.ssh_failed_sources.length > 0 && (
                                                <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-300">
                                                    Attackers:{' '}
                                                    {row.ssh_failed_sources
                                                        .slice(0, 5)
                                                        .map((s) => `${s.ip} (${s.attempts}x)`)
                                                        .join(', ')}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                            {row.fail2ban_cumulative_since_start !== null
                                                ? row.fail2ban_cumulative_since_start
                                                : 'N/A'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </AppLayout>
    );
}
