import { Link, router } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import TablePagination, { usePagination } from '../../components/TablePagination';
import AppLayout from '../../layouts/AppLayout';
import type { AlertItem, ServerItem } from '../../types';

interface AppLogsPayload {
    canViewLogs: boolean;
    errorFileLines: string[];
    journalLines: string[];
}

interface AlertsIndexProps {
    alerts: AlertItem[];
    servers: ServerItem[];
    appLogs?: AppLogsPayload;
    filters: {
        state?: string | null;
        severity?: string | null;
        server_id?: number | null;
        rule_code?: string | null;
    };
}

export default function AlertsIndex({ alerts, servers, appLogs, filters }: AlertsIndexProps) {
    const [activeTab, setActiveTab] = useState<'alerts' | 'logs'>('alerts');
    const [logSource, setLogSource] = useState<'errors' | 'journal'>('errors');
    const [logSearch, setLogSearch] = useState('');
    const [state, setState] = useState(filters.state ?? '');
    const [severity, setSeverity] = useState(filters.severity ?? '');
    const [serverId, setServerId] = useState(filters.server_id ? String(filters.server_id) : '');

    const applyFilter = (e: FormEvent) => {
        e.preventDefault();
        router.get(
            '/alerts',
            {
                state: state || undefined,
                severity: severity || undefined,
                server_id: serverId || undefined,
            },
            { preserveState: true },
        );
    };

    const serverMap = new Map(servers.map((s) => [s.id, s.label]));
    const pagination = usePagination(alerts, 15);
    const activeLogLines = logSource === 'errors' ? (appLogs?.errorFileLines ?? []) : (appLogs?.journalLines ?? []);
    const filteredLogLines = activeLogLines.filter((line) =>
        logSearch.trim() ? line.toLowerCase().includes(logSearch.trim().toLowerCase()) : true,
    );
    const logsPagination = usePagination(filteredLogLines, 25);

    return (
        <AppLayout title="Alert Center">
            <div className="space-y-6">
                {appLogs?.canViewLogs && (
                    <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                        <button
                            type="button"
                            onClick={() => setActiveTab('alerts')}
                            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                                activeTab === 'alerts'
                                    ? 'bg-sky-600 text-white shadow-sm'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                            }`}
                        >
                            Server Alerts ({alerts.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('logs')}
                            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                                activeTab === 'logs'
                                    ? 'bg-sky-600 text-white shadow-sm'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                            }`}
                        >
                            Laravel / App Logs (
                            {(appLogs.errorFileLines?.length ?? 0) + (appLogs.journalLines?.length ?? 0)})
                        </button>
                    </div>
                )}

                {activeTab === 'logs' && appLogs?.canViewLogs ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setLogSource('errors')}
                                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                                        logSource === 'errors'
                                            ? 'bg-rose-600 text-white'
                                            : 'border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                                    }`}
                                >
                                    5xx &amp; Error Log ({appLogs.errorFileLines.length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setLogSource('journal')}
                                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                                        logSource === 'journal'
                                            ? 'bg-sky-600 text-white'
                                            : 'border border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                                    }`}
                                >
                                    Journald (jagaserver) ({appLogs.journalLines.length})
                                </button>
                            </div>
                            <div className="flex items-center gap-2">
                                <input
                                    type="text"
                                    value={logSearch}
                                    onChange={(e) => setLogSearch(e.target.value)}
                                    placeholder="Cari di log (mis. 500, panic, DELETE)..."
                                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                />
                                <button
                                    type="button"
                                    onClick={() => router.reload({ only: ['appLogs'] })}
                                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                >
                                    Refresh
                                </button>
                            </div>
                        </div>

                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                        <th className="px-4 py-2.5">#</th>
                                        <th className="px-4 py-2.5">Log Entry</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                    {logsPagination.paginatedItems.length === 0 ? (
                                        <tr>
                                            <td colSpan={2} className="px-4 py-8 text-center text-slate-500">
                                                Belum ada log tercatat pada sumber ini.
                                            </td>
                                        </tr>
                                    ) : (
                                        logsPagination.paginatedItems.map((line, idx) => (
                                            <tr
                                                key={`${logSource}-${idx}`}
                                                className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                            >
                                                <td className="w-12 px-4 py-2 font-mono text-slate-400">
                                                    {(logsPagination.page - 1) * logsPagination.pageSize + idx + 1}
                                                </td>
                                                <td className="break-all px-4 py-2 font-mono text-slate-800 dark:text-slate-200">
                                                    {line}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                            <TablePagination
                                total={filteredLogLines.length}
                                page={logsPagination.page}
                                pageSize={logsPagination.pageSize}
                                onPageChange={logsPagination.setPage}
                                onPageSizeChange={logsPagination.setPageSize}
                            />
                        </div>
                    </div>
                ) : (
                    <>
                        <form onSubmit={applyFilter} className="flex flex-wrap items-center gap-3">
                            <select
                                value={state}
                                onChange={(e) => setState(e.target.value)}
                                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            >
                                <option value="">All states</option>
                                <option value="open">Open</option>
                                <option value="acknowledged">Acknowledged</option>
                                <option value="suppressed">Suppressed</option>
                                <option value="resolved">Resolved</option>
                            </select>

                            <select
                                value={severity}
                                onChange={(e) => setSeverity(e.target.value)}
                                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            >
                                <option value="">All severities</option>
                                <option value="critical">Critical</option>
                                <option value="warning">Warning</option>
                            </select>

                            <select
                                value={serverId}
                                onChange={(e) => setServerId(e.target.value)}
                                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            >
                                <option value="">All servers</option>
                                {servers.map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.label}
                                    </option>
                                ))}
                            </select>

                            <button
                                type="submit"
                                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                            >
                                Filter
                            </button>
                        </form>

                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <table className="w-full text-left text-sm">
                                <thead>
                                    <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        <th className="px-5 py-3">Severity</th>
                                        <th className="px-5 py-3">Alert / Rule</th>
                                        <th className="px-5 py-3">Server</th>
                                        <th className="px-5 py-3">State</th>
                                        <th className="px-5 py-3">Occurrences</th>
                                        <th className="px-5 py-3">Last Seen</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                    {alerts.length === 0 ? (
                                        <tr>
                                            <td
                                                colSpan={6}
                                                className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                                            >
                                                No incidents matching your filters.
                                            </td>
                                        </tr>
                                    ) : (
                                        pagination.paginatedItems.map((alert) => (
                                            <tr key={alert.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                <td className="px-5 py-3 font-mono text-xs uppercase">
                                                    <span
                                                        className={
                                                            alert.severity === 'critical'
                                                                ? 'text-rose-400'
                                                                : 'text-amber-300'
                                                        }
                                                    >
                                                        {alert.severity}
                                                    </span>
                                                </td>
                                                <td className="px-5 py-3">
                                                    <Link
                                                        href={`/alerts/${alert.id}`}
                                                        className="font-medium text-slate-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-300"
                                                    >
                                                        {alert.title}
                                                    </Link>
                                                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                                        {alert.rule_code} · {alert.reason_code}
                                                    </div>
                                                </td>
                                                <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-300">
                                                    {serverMap.get(alert.server_id) ?? `#${alert.server_id}`}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs uppercase text-slate-700 dark:text-slate-200">
                                                    {alert.state}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                    {alert.occurrence_count}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                    {alert.last_seen_at}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                            <TablePagination
                                total={alerts.length}
                                page={pagination.page}
                                pageSize={pagination.pageSize}
                                onPageChange={pagination.setPage}
                                onPageSizeChange={pagination.setPageSize}
                            />
                        </div>
                    </>
                )}
            </div>
        </AppLayout>
    );
}
