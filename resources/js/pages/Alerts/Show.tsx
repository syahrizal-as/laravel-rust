import { Link, router, useForm } from '@inertiajs/react';
import type { FormEvent } from 'react';
import AppLayout from '../../layouts/AppLayout';
import type { AlertItem, ServerItem } from '../../types';

interface OccurrenceItem {
    id: number;
    reason_code: string;
    observed_at: string;
}

interface AcknowledgementItem {
    id: number;
    note: string;
    acknowledged_at: string;
}

interface DeliveryItem {
    id: number;
    channel: string;
    event_type: string;
    status: string;
    attempt: number;
    last_error: string | null;
}

interface AlertShowProps {
    alert: AlertItem;
    server: ServerItem | null;
    occurrences: OccurrenceItem[];
    acknowledgements: AcknowledgementItem[];
    deliveries: DeliveryItem[];
    canAcknowledge: boolean;
    canResolve: boolean;
}

export default function AlertShow({
    alert,
    server,
    occurrences,
    acknowledgements,
    deliveries,
    canAcknowledge,
    canResolve,
}: AlertShowProps) {
    const ackForm = useForm({ note: '' });

    const submitAck = (e: FormEvent) => {
        e.preventDefault();
        ackForm.post(`/alerts/${alert.id}/acknowledge`, {
            preserveScroll: true,
            onSuccess: () => ackForm.reset(),
        });
    };

    const resolveAlert = () => {
        router.post(`/alerts/${alert.id}/resolve`, {}, { preserveScroll: true });
    };

    return (
        <AppLayout title={`Alert #${alert.id}: ${alert.title}`}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <Link
                        href="/alerts"
                        className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:text-white"
                    >
                        ← Back to Alert Center
                    </Link>
                    <div className="flex items-center gap-3">
                        <span className="rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 font-mono text-xs uppercase text-amber-300">
                            {alert.severity} · {alert.state}
                        </span>
                        {canResolve && alert.state !== 'resolved' && (
                            <button
                                type="button"
                                onClick={resolveAlert}
                                className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-600"
                            >
                                Resolve Administratively
                            </button>
                        )}
                    </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-4">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Server</div>
                        <div className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                            {server ? (
                                <Link
                                    href={`/servers/${server.id}`}
                                    className="hover:text-sky-600 dark:hover:text-sky-300"
                                >
                                    {server.label}
                                </Link>
                            ) : (
                                `#${alert.server_id}`
                            )}
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-4">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Rule / Reason</div>
                        <div className="mt-1 font-mono text-xs text-slate-900 dark:text-white">
                            {alert.rule_code} ({alert.reason_code})
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-4">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Occurrences</div>
                        <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">
                            {alert.occurrence_count}
                        </div>
                    </div>
                </div>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-5">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Sanitized Evidence</h2>
                    <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-50 dark:bg-slate-950 p-4 font-mono text-xs text-emerald-300">
                        {JSON.stringify(alert.evidence, null, 2)}
                    </pre>
                </section>

                {canAcknowledge && alert.state !== 'resolved' && (
                    <form
                        onSubmit={submitAck}
                        className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-5"
                    >
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Acknowledge with Note</h2>
                        <div className="mt-3 flex gap-3">
                            <input
                                type="text"
                                required
                                value={ackForm.data.note}
                                onChange={(e) => ackForm.setData('note', e.target.value)}
                                placeholder="Investigating via runbook..."
                                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-white"
                            />
                            <button
                                type="submit"
                                disabled={ackForm.processing}
                                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500"
                            >
                                Acknowledge
                            </button>
                        </div>
                    </form>
                )}

                <div className="grid gap-6 md:grid-cols-2">
                    <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-5">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Acknowledgements ({acknowledgements.length})
                        </h2>
                        <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                            {acknowledgements.map((ack) => (
                                <li key={ack.id} className="py-2.5">
                                    <div className="text-slate-900 dark:text-white">{ack.note}</div>
                                    <div className="mt-1 font-mono text-slate-500 dark:text-slate-400">
                                        {ack.acknowledged_at}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </section>

                    <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-5">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Notification Deliveries ({deliveries.length})
                        </h2>
                        <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                            {deliveries.map((del) => (
                                <li key={del.id} className="flex justify-between py-2.5">
                                    <span className="font-mono text-slate-700 dark:text-slate-200">
                                        {del.channel}:{del.event_type} (attempt {del.attempt})
                                    </span>
                                    <span className="font-mono text-emerald-300">{del.status}</span>
                                </li>
                            ))}
                        </ul>
                    </section>
                </div>

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-5">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Recent Occurrences ({occurrences.length})
                    </h2>
                    <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                        {occurrences.map((occ) => (
                            <li key={occ.id} className="flex justify-between py-2 font-mono">
                                <span className="text-slate-600 dark:text-slate-300">{occ.reason_code}</span>
                                <span className="text-slate-500 dark:text-slate-400">{occ.observed_at}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            </div>
        </AppLayout>
    );
}
