import { IpGeoBadge, type IpGeoMap } from '../IpGeoBadge';
import { ServerPortsPanel } from '../ServerPortsPanel';
import { AreaTrendChart, GaugeRing } from '../TelemetryCharts';
import type { ServerItem, ServerPortItem } from '../../types';
import { formatObservedWib, formatPublicBytes, formatUptime } from './format';
import type { ServerTelemetry } from './telemetry';
import type { ProbeResultItem, TabKey } from './types';

interface OverviewTabProps {
    telemetry: ServerTelemetry;
    server: ServerItem;
    serverPorts: ServerPortItem[];
    sshPort: number;
    ipGeo: IpGeoMap;
    latestSshProbe: ProbeResultItem | null;
    setTab: (tab: TabKey) => void;
}

export function OverviewTab(props: OverviewTabProps) {
    const { server, serverPorts, sshPort, ipGeo, latestSshProbe, setTab } = props;
    const {
        bannedIpsLabels,
        bannedIpsSeries,
        cpuLabels,
        cpuLoadPct,
        cpuSeries,
        discoveredDomains,
        displayS3Prefix,
        fail2ban,
        failedAttemptsLabels,
        failedAttemptsSeries,
        hasPublicManifestMetrics,
        isPublicS3Sentinel,
        isS3Server,
        latestAny,
        latestS3Probe,
        load,
        mem,
        memUsedMb,
        memUsedPct,
        ramLabels,
        ramSeries,
        rootDisk,
        s3Cfg,
        services,
        sshAuth,
        topProcesses,
    } = props.telemetry;

    return (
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
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Host & Network Details</h2>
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
                            <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">{server.timezone}</dd>
                        </div>
                        {server.public_domains.length > 0 && (
                            <div className="col-span-2">
                                <dt className="text-slate-500 dark:text-slate-400">Public Domains (Configured)</dt>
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
                                <span className="font-mono">freshness_verified=false</span>). Pastikan kredensial
                                memiliki izin <span className="font-mono">s3:ListBucket</span>.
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
                                    {server.secret_reference ? 'file:///... (configured)' : 'not configured'}
                                </dd>
                            </div>
                            {isPublicS3Sentinel && (
                                <>
                                    <div>
                                        <dt className="text-slate-500 dark:text-slate-400">Ukuran Public</dt>
                                        <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                            {hasPublicManifestMetrics &&
                                            typeof latestS3Probe?.metrics.total_size_bytes === 'number'
                                                ? formatPublicBytes(latestS3Probe.metrics.total_size_bytes)
                                                : 'Tidak tersedia'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-slate-500 dark:text-slate-400">Jumlah Object</dt>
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
                                    const isDailyGroup = latestS3Probe.metrics.display_mode === 'daily_group';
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
                                                    {isDailyGroup ? 'Folder Harian Terbaru' : 'Object Terbaru'}
                                                </dt>
                                                <dd className="mt-0.5 break-all font-mono text-slate-900 dark:text-white">
                                                    {displayKey}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt className="text-slate-500 dark:text-slate-400">Umur Object</dt>
                                                <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                    {typeof latestS3Probe.metrics.latest_age_seconds === 'number'
                                                        ? `${Math.floor(latestS3Probe.metrics.latest_age_seconds / 3600)}j ${Math.floor((latestS3Probe.metrics.latest_age_seconds % 3600) / 60)}m`
                                                        : '-'}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt className="text-slate-500 dark:text-slate-400">Ukuran</dt>
                                                <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                                                    {typeof sizeBytes === 'number'
                                                        ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
                                                        : '-'}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt className="text-slate-500 dark:text-slate-400">Jumlah Object</dt>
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
                <ServerPortsPanel ports={serverPorts} listeners={latestSshProbe?.metrics.listeners} sshPort={sshPort} />
            )}

            {services.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Systemd Services</h2>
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
                                        <td className="px-5 py-2 text-slate-500 dark:text-slate-400">{proc.user}</td>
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
    );
}
