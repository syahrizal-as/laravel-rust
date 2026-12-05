import { router } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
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

interface AuditLogsIndexProps {
    logs: AuditLogRow[];
    filters: {
        action?: string | null;
        target_type?: string | null;
    };
}

export default function AuditLogsIndex({ logs, filters }: AuditLogsIndexProps) {
    const [action, setAction] = useState(filters.action ?? '');
    const [targetType, setTargetType] = useState(filters.target_type ?? '');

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
                        placeholder="Filter action (e.g. server.created)"
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-white"
                    />
                    <input
                        type="text"
                        value={targetType}
                        onChange={(e) => setTargetType(e.target.value)}
                        placeholder="Target type (e.g. server, alert)"
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-white"
                    />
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
                                <th className="px-5 py-3">Timestamp (UTC)</th>
                                <th className="px-5 py-3">Action</th>
                                <th className="px-5 py-3">Actor</th>
                                <th className="px-5 py-3">Target</th>
                                <th className="px-5 py-3">Changed Fields (Sanitized)</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                            {logs.length === 0 ? (
                                <tr>
                                    <td
                                        colSpan={5}
                                        className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                    >
                                        No audit records found.
                                    </td>
                                </tr>
                            ) : (
                                logs.map((log) => (
                                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                        <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                            {log.created_at}
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-emerald-300">{log.action}</td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                            {log.actor_id ? `User #${log.actor_id}` : 'System'}
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                            {log.target_type}
                                            {log.target_id ? `#${log.target_id}` : ''}
                                        </td>
                                        <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                            {log.changed_fields ? JSON.stringify(log.changed_fields) : '—'}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </AppLayout>
    );
}
