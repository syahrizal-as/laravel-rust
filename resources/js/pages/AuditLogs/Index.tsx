import { router } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { IpGeoBadge, type IpGeoMap } from '../../components/IpGeoBadge';
import TablePagination, { usePagination } from '../../components/TablePagination';
import AppLayout from '../../layouts/AppLayout';

interface AuditLogRow {
    id: number;
    actor_id: number | null;
    action: string;
    target_type: string;
    target_id: string | null;
    changed_fields: Record<string, unknown> | null;
    ip_address: string | null;
    created_at: string;
}

interface ActorInfo {
    name: string;
    email: string;
}

interface AuditLogsIndexProps {
    logs: AuditLogRow[];
    actors?: Record<string, ActorInfo>;
    ipGeo?: IpGeoMap;
    filters: {
        action?: string | null;
        target_type?: string | null;
    };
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
        second: '2-digit',
        hour12: false,
    })} WIB`;
}

export default function AuditLogsIndex({ logs, actors = {}, ipGeo = {}, filters }: AuditLogsIndexProps) {
    const [action, setAction] = useState(filters.action ?? '');
    const [targetType, setTargetType] = useState(filters.target_type ?? '');
    const pagination = usePagination(logs, 15);

    const applyFilter = (e: FormEvent) => {
        e.preventDefault();
        router.get(
            '/audit-logs',
            {
                action: action || undefined,
                target_type: targetType || undefined,
            },
            { preserveState: true },
        );
    };

    return (
        <AppLayout title="Audit Trail (Append-Only)">
            <div className="space-y-6">
                <form onSubmit={applyFilter} className="flex flex-wrap items-center gap-3">
                    <input
                        type="text"
                        value={action}
                        onChange={(e) => setAction(e.target.value)}
                        placeholder="Filter action (e.g. auth.login, server.created)"
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <input
                        type="text"
                        value={targetType}
                        onChange={(e) => setTargetType(e.target.value)}
                        placeholder="Target type (e.g. user, server, alert)"
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <button
                        type="submit"
                        className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-600"
                    >
                        Filter
                    </button>
                </form>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Timestamp (WIB)</th>
                                    <th className="px-5 py-3">Action</th>
                                    <th className="px-5 py-3">Actor</th>
                                    <th className="px-5 py-3">IP Address</th>
                                    <th className="px-5 py-3">Target</th>
                                    <th className="px-5 py-3">Details / Changed Fields</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {logs.length === 0 ? (
                                    <tr>
                                        <td
                                            colSpan={6}
                                            className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                        >
                                            No audit records found.
                                        </td>
                                    </tr>
                                ) : (
                                    pagination.paginatedItems.map((log) => {
                                        const actor = log.actor_id ? actors[String(log.actor_id)] : undefined;
                                        return (
                                            <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                    {formatWib(log.created_at)}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs font-semibold text-sky-600 dark:text-sky-300">
                                                    {log.action}
                                                </td>
                                                <td className="px-5 py-3 text-xs">
                                                    {actor ? (
                                                        <div>
                                                            <div className="font-medium text-slate-900 dark:text-white">
                                                                {actor.name}
                                                            </div>
                                                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                                {actor.email}
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <span className="font-mono text-slate-600 dark:text-slate-300">
                                                            {log.actor_id ? `User #${log.actor_id}` : 'System'}
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                    {log.ip_address ? (
                                                        <span className="inline-flex items-center gap-1.5">
                                                            <span>{log.ip_address}</span>
                                                            <IpGeoBadge geo={ipGeo[log.ip_address]} />
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-400">—</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                    {log.target_type}
                                                    {log.target_id ? `#${log.target_id}` : ''}
                                                </td>
                                                <td className="max-w-md break-all px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                    {log.changed_fields ? JSON.stringify(log.changed_fields) : '—'}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={logs.length}
                        page={pagination.page}
                        pageSize={pagination.pageSize}
                        onPageChange={pagination.setPage}
                        onPageSizeChange={pagination.setPageSize}
                    />
                </div>
            </div>
        </AppLayout>
    );
}
