import { AreaTrendChart, GaugeRing } from '../TelemetryCharts';
import { formatObservedWib, formatUptime } from './format';
import type { ServerTelemetry } from './telemetry';
import type { ProbeResultItem } from './types';

interface ResourcesTabProps {
    telemetry: ServerTelemetry;
    latestSshProbe: ProbeResultItem | null;
}

export function ResourcesTab(props: ResourcesTabProps) {
    const { latestSshProbe } = props;
    const {
        cpuLabels,
        cpuLoadPct,
        cpuSeries,
        dbProcesses,
        load,
        mem,
        memAvailPct,
        ramLabels,
        ramSeries,
        topProcesses,
    } = props.telemetry;

    return (
        <div className="space-y-6">
            {!latestSshProbe ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                    No CPU/RAM telemetry collected yet. Click <strong>Test Connection / Run Probe</strong> above to
                    collect a snapshot.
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
                                    <span className="font-mono">{formatObservedWib(latestSshProbe.observed_at)}</span>
                                </p>
                            </div>
                            <span className="font-mono text-xs text-slate-400">{topProcesses.length} processes</span>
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
                                    <span className="font-mono">{formatObservedWib(latestSshProbe.observed_at)}</span>
                                </p>
                            </div>
                            <span className="font-mono text-xs text-slate-400">{dbProcesses.length} active</span>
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
                                            <tr key={q.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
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
    );
}
