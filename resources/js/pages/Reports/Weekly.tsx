import { Link } from '@inertiajs/react';
import { IpGeoBadge, type IpGeoMap } from '../../components/IpGeoBadge';
import { GaugeRing } from '../../components/TelemetryCharts';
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

interface WeeklyReportProps {
    report: {
        window_days: number;
        generated_at: string;
        servers: WeeklyServerRow[];
    };
    ipGeo?: IpGeoMap;
}

function formatWib(raw: string): string {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
        return raw;
    }
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    })} WIB`;
}

export default function WeeklyReport({ report, ipGeo = {} }: WeeklyReportProps) {
    const servers = report.servers;

    const totalProbes = servers.reduce((sum, s) => sum + s.probes_7d, 0);
    const totalSuccess = servers.reduce((sum, s) => sum + s.probes_success_7d, 0);
    const totalFailed = servers.reduce((sum, s) => sum + s.probes_failed_7d, 0);
    const fleetCoveragePct = totalProbes > 0 ? (totalSuccess / totalProbes) * 100 : null;

    const totalAlertsOpened = servers.reduce((sum, s) => sum + s.alerts_opened_7d, 0);
    const totalAlertsResolved = servers.reduce((sum, s) => sum + s.alerts_resolved_7d, 0);

    const totalCumulativeBans = servers.reduce((sum, s) => sum + (s.fail2ban_cumulative_since_start ?? 0), 0);
    const totalActiveBannedIps = servers.reduce((sum, s) => sum + s.fail2ban_banned_ips.length, 0);

    const cpuRows = servers.filter((s) => s.avg_cpu_load_1m !== null);
    const avgFleetCpu =
        cpuRows.length > 0 ? cpuRows.reduce((sum, s) => sum + s.avg_cpu_load_1m!, 0) / cpuRows.length : null;

    const ramRows = servers.filter((s) => s.avg_ram_used_pct !== null);
    const avgFleetRam =
        ramRows.length > 0 ? ramRows.reduce((sum, s) => sum + s.avg_ram_used_pct!, 0) / ramRows.length : null;

    const maxBans = Math.max(...servers.map((s) => s.fail2ban_cumulative_since_start ?? 0), 1);

    const attackerMap = new Map<string, { ip: string; attempts: number; servers: string[] }>();
    for (const row of servers) {
        for (const src of row.ssh_failed_sources) {
            const existing = attackerMap.get(src.ip) ?? { ip: src.ip, attempts: 0, servers: [] };
            existing.attempts += src.attempts;
            if (!existing.servers.includes(row.label)) {
                existing.servers.push(row.label);
            }
            attackerMap.set(src.ip, existing);
        }
    }
    const topAttackers = [...attackerMap.values()]
        .sort((a, b) => b.attempts - a.attempts || a.ip.localeCompare(b.ip))
        .slice(0, 8);
    const maxAttackerAttempts = Math.max(...topAttackers.map((a) => a.attempts), 1);

    return (
        <AppLayout title="Weekly Report (7-Day Window)">
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 text-xs text-slate-600 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:shadow-none">
                    <div>
                        <span className="font-semibold text-slate-900 dark:text-white">
                            Window: Last {report.window_days} days
                        </span>
                        <span className="mx-2 text-slate-300 dark:text-slate-700">|</span>
                        <span>
                            Generated:{' '}
                            <span className="font-mono text-emerald-600 dark:text-emerald-300">
                                {formatWib(report.generated_at)}
                            </span>
                        </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Fail2ban cumulative count is measured since service start.
                    </div>
                </div>

                <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <GaugeRing
                        label="Fleet Probe Coverage (7d)"
                        percent={fleetCoveragePct}
                        detail={`${totalSuccess} ok · ${totalFailed} fail`}
                        higherIsBetter
                    />
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Avg Fleet Load / RAM</div>
                        <div className="mt-2 font-mono text-xl font-semibold text-slate-900 dark:text-white">
                            {avgFleetCpu !== null ? avgFleetCpu.toFixed(2) : 'N/A'}
                            <span className="ml-2 text-sm font-normal text-sky-600 dark:text-sky-400">
                                {avgFleetRam !== null ? `· ${avgFleetRam.toFixed(1)}% RAM` : ''}
                            </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">Across {servers.length} monitored hosts</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Incidents (7d)</div>
                        <div className="mt-2 font-mono text-xl font-semibold text-slate-900 dark:text-white">
                            {totalAlertsOpened} opened
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                            {totalAlertsResolved} resolved
                        </div>
                    </div>
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4">
                        <div className="text-xs text-rose-700 dark:text-rose-300">Fail2ban Cumulative Bans</div>
                        <div className="mt-2 font-mono text-xl font-semibold text-rose-800 dark:text-rose-200">
                            {totalCumulativeBans.toLocaleString()}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-rose-600/90 dark:text-rose-300/80">
                            {totalActiveBannedIps} currently active bans
                        </div>
                    </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="mb-4 flex items-center justify-between">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Probe Coverage by Server (7d)
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Successful vs failed checks per host
                                </p>
                            </div>
                            <span className="font-mono text-xs text-slate-400">{totalProbes} probes</span>
                        </div>
                        <div className="space-y-3">
                            {servers.map((row) => {
                                const pct = row.coverage_percent_7d ?? 0;
                                const barColor =
                                    row.coverage_percent_7d === null
                                        ? 'bg-slate-300 dark:bg-slate-700'
                                        : pct >= 95
                                          ? 'bg-emerald-500'
                                          : pct >= 70
                                            ? 'bg-amber-500'
                                            : 'bg-rose-500';
                                return (
                                    <div key={row.server_id} className="space-y-1">
                                        <div className="flex items-center justify-between text-xs">
                                            <Link
                                                href={`/servers/${row.server_id}`}
                                                className="font-medium text-slate-800 hover:text-sky-600 dark:text-slate-200 dark:hover:text-sky-300"
                                            >
                                                {row.label}
                                            </Link>
                                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                {row.coverage_percent_7d !== null
                                                    ? `${row.coverage_percent_7d.toFixed(1)}% (${row.probes_success_7d}/${row.probes_7d})`
                                                    : 'N/A'}
                                            </span>
                                        </div>
                                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                            <div
                                                className={`h-full rounded-full transition-all ${barColor}`}
                                                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="mb-4 flex items-center justify-between">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Resource Utilization (RAM & Disk)
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    7-day average RAM vs latest root disk usage
                                </p>
                            </div>
                            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="inline-flex items-center gap-1">
                                    <span className="h-2 w-2 rounded-full bg-sky-500" /> RAM
                                </span>
                                <span className="inline-flex items-center gap-1">
                                    <span className="h-2 w-2 rounded-full bg-emerald-500" /> Disk
                                </span>
                            </div>
                        </div>
                        <div className="space-y-3.5">
                            {servers.map((row) => {
                                const ram = row.avg_ram_used_pct ?? 0;
                                const disk = row.latest_disk_pct ?? 0;
                                return (
                                    <div key={row.server_id} className="space-y-1.5">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="font-medium text-slate-800 dark:text-slate-200">
                                                {row.label}
                                            </span>
                                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                RAM {row.avg_ram_used_pct !== null ? `${ram.toFixed(1)}%` : 'N/A'} · Disk{' '}
                                                {row.latest_disk_pct !== null ? `${disk.toFixed(0)}%` : 'N/A'}
                                            </span>
                                        </div>
                                        <div className="space-y-1">
                                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                                <div
                                                    className="h-full rounded-full bg-sky-500"
                                                    style={{ width: `${Math.min(100, Math.max(0, ram))}%` }}
                                                />
                                            </div>
                                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                                <div
                                                    className={`h-full rounded-full ${
                                                        disk >= 85 ? 'bg-rose-500' : 'bg-emerald-500'
                                                    }`}
                                                    style={{ width: `${Math.min(100, Math.max(0, disk))}%` }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="mb-4 flex items-center justify-between">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Fail2ban Cumulative Bans by Host
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Total banned IPs since fail2ban service start
                                </p>
                            </div>
                            <span className="font-mono text-xs text-rose-600 dark:text-rose-300">
                                {totalCumulativeBans} total
                            </span>
                        </div>
                        <div className="space-y-3">
                            {servers.map((row) => {
                                const bans = row.fail2ban_cumulative_since_start ?? 0;
                                const widthPct = maxBans > 0 ? (bans / maxBans) * 100 : 0;
                                return (
                                    <div key={row.server_id} className="space-y-1">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="font-medium text-slate-800 dark:text-slate-200">
                                                {row.label}
                                            </span>
                                            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                                {row.fail2ban_cumulative_since_start !== null ? `${bans} bans` : 'N/A'}
                                            </span>
                                        </div>
                                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                            <div
                                                className="h-full rounded-full bg-rose-500"
                                                style={{ width: `${Math.min(100, Math.max(0, widthPct))}%` }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="mb-4 flex items-center justify-between">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Top SSH Attacker IPs (Latest Snapshot)
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Highest recent failed SSH login sources across fleet
                                </p>
                            </div>
                            <span className="font-mono text-xs text-amber-600 dark:text-amber-300">
                                {topAttackers.length} top IPs
                            </span>
                        </div>
                        {topAttackers.length === 0 ? (
                            <div className="py-6 text-center text-xs text-slate-400">
                                No recent SSH attacker IPs recorded.
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                {topAttackers.map((att) => {
                                    const widthPct = (att.attempts / maxAttackerAttempts) * 100;
                                    return (
                                        <div key={att.ip} className="space-y-1">
                                            <div className="flex items-center justify-between text-xs">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                                        {att.ip}
                                                    </span>
                                                    <IpGeoBadge geo={ipGeo[att.ip]} />
                                                    <span className="text-[11px] text-slate-400">
                                                        {att.servers.join(', ')}
                                                    </span>
                                                </div>
                                                <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-300">
                                                    {att.attempts}x
                                                </span>
                                            </div>
                                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                                <div
                                                    className="h-full rounded-full bg-amber-500"
                                                    style={{ width: `${Math.min(100, Math.max(0, widthPct))}%` }}
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </section>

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
                                    <th className="px-5 py-3">Fail2ban & Attackers</th>
                                    <th className="px-5 py-3 text-right">Fail2ban Cumulative</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {report.servers.map((row) => (
                                    <tr key={row.server_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                        <td className="px-5 py-3">
                                            <Link
                                                href={`/servers/${row.server_id}`}
                                                className="font-medium text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-300"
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
                                                    <span
                                                        className={`font-semibold ${
                                                            row.coverage_percent_7d >= 95
                                                                ? 'text-emerald-600 dark:text-emerald-300'
                                                                : row.coverage_percent_7d >= 70
                                                                  ? 'text-amber-600 dark:text-amber-300'
                                                                  : 'text-rose-600 dark:text-rose-300'
                                                        }`}
                                                    >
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
                                                <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                                                    <span>Banned:</span>
                                                    {row.fail2ban_banned_ips.map((ip) => (
                                                        <span key={ip} className="inline-flex items-center gap-1">
                                                            <span>{ip}</span>
                                                            <IpGeoBadge geo={ipGeo[ip]} />
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                            {row.ssh_failed_sources.length > 0 && (
                                                <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-amber-600 dark:text-amber-300">
                                                    <span>Attackers:</span>
                                                    {row.ssh_failed_sources.slice(0, 5).map((s) => (
                                                        <span key={s.ip} className="inline-flex items-center gap-1">
                                                            <span>
                                                                {s.ip} ({s.attempts}x)
                                                            </span>
                                                            <IpGeoBadge geo={ipGeo[s.ip]} />
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-5 py-3 text-right font-mono text-xs text-slate-500 dark:text-slate-400">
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
