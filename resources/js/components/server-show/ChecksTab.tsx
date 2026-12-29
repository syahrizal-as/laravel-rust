import { formatObservedWib } from './format';
import type { ProbeResultItem } from './types';

interface ChecksTabProps {
    recentProbes: ProbeResultItem[];
}

export function ChecksTab(props: ChecksTabProps) {
    const { recentProbes } = props;

    return (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
            <table className="w-full text-left text-sm">
                <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3">Reason</th>
                        <th className="px-5 py-3">Duration</th>
                        <th className="px-5 py-3">Evidence</th>
                        <th className="px-5 py-3">Observed At</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {recentProbes.length === 0 ? (
                        <tr>
                            <td
                                colSpan={5}
                                className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                            >
                                No probe results yet.
                            </td>
                        </tr>
                    ) : (
                        recentProbes.map((probe) => (
                            <tr key={probe.id}>
                                <td className="px-5 py-3 font-mono text-xs font-semibold uppercase text-slate-900 dark:text-white">
                                    {probe.status}
                                </td>
                                <td className="px-5 py-3 font-mono text-xs text-rose-500 dark:text-rose-400">
                                    {probe.reason_code ?? '—'}
                                </td>
                                <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                    {probe.duration_ms} ms
                                </td>
                                <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                    {JSON.stringify(probe.sanitized_evidence)}
                                </td>
                                <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                    {formatObservedWib(probe.observed_at)}
                                </td>
                            </tr>
                        ))
                    )}
                </tbody>
            </table>
        </div>
    );
}
