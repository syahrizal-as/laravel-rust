import { Link } from '@inertiajs/react';
import { CARD } from '../traffic/events';
import {
    coverageLevel,
    diskLevel,
    formatCoverage,
    formatNumber,
    type Issue,
    type Level,
    openIncidents,
    ramLevel,
    rankServers,
    type WeeklyServerRow,
} from './report';

const FILL: Record<Level, string> = {
    ok: 'bg-sky-500',
    warning: 'bg-amber-500',
    critical: 'bg-rose-500',
};

const VALUE: Record<Level, string> = {
    ok: 'text-slate-700 dark:text-slate-200',
    warning: 'font-semibold text-amber-700 dark:text-amber-300',
    critical: 'font-semibold text-rose-700 dark:text-rose-300',
};

const BADGE: Record<Issue['level'], string> = {
    warning: 'bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300',
    critical: 'bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-300',
};

const HEAD = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3 whitespace-nowrap tabular-nums';

function UsageCell({ percent, level, digits }: { percent: number | null; level: Level; digits: number }) {
    if (percent === null) {
        return <td className={`${CELL} text-slate-500 dark:text-slate-400`}>Tidak ada data</td>;
    }
    return (
        <td className={CELL}>
            <div className="flex items-center gap-3">
                <span aria-hidden className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <span
                        className={`block h-full rounded-full ${FILL[level]}`}
                        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
                    />
                </span>
                <span className={`${VALUE[level]}`}>{formatNumber(percent, digits)}%</span>
            </div>
        </td>
    );
}

function ServerRow({ row, issues }: { row: WeeklyServerRow; issues: Issue[] }) {
    const open = openIncidents(row);
    return (
        <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
            <th scope="row" className="px-4 py-3 pl-5 text-left font-normal">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                        href={`/servers/${row.server_id}`}
                        className="font-medium whitespace-nowrap text-slate-900 hover:text-sky-700 dark:text-white dark:hover:text-sky-300"
                    >
                        {row.label}
                    </Link>
                    {issues.map((issue) => (
                        <span
                            key={issue.label}
                            className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${BADGE[issue.level]}`}
                        >
                            {issue.label}
                        </span>
                    ))}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {row.hostname}
                    {row.lifecycle_status !== 'active' && ` · ${row.lifecycle_status}`}
                </div>
            </th>
            <UsageCell percent={row.latest_disk_pct} level={diskLevel(row.latest_disk_pct)} digits={0} />
            <UsageCell percent={row.avg_ram_used_pct} level={ramLevel(row.avg_ram_used_pct)} digits={1} />
            <td className={`${CELL} text-right text-slate-700 dark:text-slate-200`}>
                {row.avg_cpu_load_1m !== null ? formatNumber(row.avg_cpu_load_1m, 2) : '–'}
            </td>
            <td className={`${CELL} text-right`}>
                {row.coverage_percent_7d !== null ? (
                    <>
                        <div className={VALUE[coverageLevel(row.coverage_percent_7d)]}>
                            {formatCoverage(row.coverage_percent_7d)}
                        </div>
                        {row.probes_failed_7d > 0 && (
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                                {formatNumber(row.probes_failed_7d)} gagal
                            </div>
                        )}
                    </>
                ) : (
                    '–'
                )}
            </td>
            <td className={`${CELL} text-right`}>
                <div className="text-slate-700 dark:text-slate-200">{formatNumber(row.alerts_opened_7d)}</div>
                {open > 0 && (
                    <div className="text-xs text-slate-500 dark:text-slate-400">{formatNumber(open)} belum selesai</div>
                )}
            </td>
            <td className={`${CELL} pr-5 text-right text-slate-700 dark:text-slate-200`}>
                {row.fail2ban_cumulative_since_start !== null ? formatNumber(row.fail2ban_cumulative_since_start) : '–'}
            </td>
        </tr>
    );
}

export function ServerHealthTable({ servers }: { servers: WeeklyServerRow[] }) {
    const ranked = rankServers(servers);
    const flagged = ranked.filter(({ issues }) => issues.length > 0).length;

    return (
        <section aria-labelledby="server-health" className={`${CARD} overflow-hidden`}>
            <div className="px-5 py-4">
                <h2 id="server-health" className="text-sm font-semibold text-slate-900 dark:text-white">
                    Kondisi server
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {flagged > 0
                        ? `${flagged} dari ${servers.length} server perlu perhatian dan tampil paling atas.`
                        : 'Tidak ada server yang melewati batas minggu ini.'}
                </p>
            </div>
            {servers.length === 0 ? (
                <p className="border-t border-slate-200 px-5 py-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Belum ada server yang dipantau.
                </p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr className="border-y border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                <th className={`${HEAD} pl-5`}>Server</th>
                                <th className={HEAD}>Disk terakhir</th>
                                <th className={HEAD}>RAM rata-rata</th>
                                <th className={`${HEAD} text-right`}>Load</th>
                                <th className={`${HEAD} text-right`}>Probe sukses</th>
                                <th className={`${HEAD} text-right`}>Insiden</th>
                                <th className={`${HEAD} pr-5 text-right`}>Total IP diblokir</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                            {ranked.map(({ row, issues }) => (
                                <ServerRow key={row.server_id} row={row} issues={issues} />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
