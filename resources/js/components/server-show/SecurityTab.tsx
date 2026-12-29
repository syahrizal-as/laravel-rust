import { IpGeoBadge, type IpGeoMap } from '../IpGeoBadge';
import { AreaTrendChart } from '../TelemetryCharts';
import { formatObservedWib } from './format';
import type { ServerTelemetry } from './telemetry';

interface SecurityTabProps {
    telemetry: ServerTelemetry;
    ipGeo: IpGeoMap;
}

export function SecurityTab(props: SecurityTabProps) {
    const { ipGeo } = props;
    const {
        bannedIpsLabels,
        bannedIpsSeries,
        fail2ban,
        failedAttemptsLabels,
        failedAttemptsSeries,
        firewall,
        securityTimeline,
        sshAuth,
    } = props.telemetry;

    const failedSources = sshAuth?.failed_sources ?? [];
    const acceptedSources = sshAuth?.accepted_sources ?? [];
    const failedListedTotal = failedSources.reduce((sum, src) => sum + src.attempts, 0);

    return (
        <div className="space-y-6">
            <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Fail2ban Posture</div>
                    {fail2ban ? (
                        <div className="mt-2 space-y-1 font-mono text-xs">
                            <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                                {fail2ban.active ? 'ACTIVE' : 'INACTIVE'} (sshd:{' '}
                                {fail2ban.sshd_jail_active ? 'ok' : 'down'})
                            </div>
                            <div className="text-slate-600 dark:text-slate-300">
                                Currently banned: {fail2ban.currently_banned}
                            </div>
                            <div className="text-slate-400">Total since start: {fail2ban.total_banned_since_start}</div>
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
                                {firewall.active ? 'ACTIVE' : 'INACTIVE'} (default: {firewall.default_incoming})
                            </div>
                            <div className="text-slate-600 dark:text-slate-300">
                                Exposed DB ports:{' '}
                                {firewall.exposed_db_ports.length === 0 ? 'None' : firewall.exposed_db_ports.join(', ')}
                            </div>
                        </div>
                    ) : (
                        <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                    )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="text-xs text-slate-500 dark:text-slate-400">SSH Auth Summary (Recent)</div>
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
                                                    ? Math.round((src.attempts / sshAuth.failed_recent) * 100)
                                                    : 0;
                                            const isBanned = fail2ban?.banned_ips?.includes(src.ip);
                                            return (
                                                <tr
                                                    key={src.ip}
                                                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                                >
                                                    <td className="px-5 py-2.5 text-slate-400">{idx + 1}</td>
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
                                                            <IpGeoBadge geo={ipGeo[src.ip]} showCountryName />
                                                        ) : (
                                                            <span className="text-slate-400">—</span>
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
                            Snapshot observation times showing when failed attempts and bans were detected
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
                                    const failedCount = probe.metrics.ssh_auth_summary?.failed_recent ?? 0;
                                    const bannedCount = probe.metrics.fail2ban?.currently_banned ?? 0;
                                    const sources = probe.metrics.ssh_auth_summary?.failed_sources ?? [];
                                    return (
                                        <tr key={probe.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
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
}
