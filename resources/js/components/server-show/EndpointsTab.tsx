import type { InertiaFormProps } from '@inertiajs/react';
import type { FormEvent } from 'react';
import type { EndpointItem } from '../../types';
import type { EndpointFormData } from './types';

interface EndpointsTabProps {
    endpoints: EndpointItem[];
    canManage: boolean;
    endpointForm: InertiaFormProps<EndpointFormData>;
    submitEndpoint: (e: FormEvent) => void;
    toggleEndpoint: (endpointId: number) => void;
    deleteEndpoint: (endpointId: number) => void;
}

export function EndpointsTab(props: EndpointsTabProps) {
    const { endpoints, canManage, endpointForm, submitEndpoint, toggleEndpoint, deleteEndpoint } = props;

    return (
        <div className="space-y-6">
            {canManage && (
                <form
                    onSubmit={submitEndpoint}
                    className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-5"
                >
                    <select
                        value={endpointForm.data.endpoint_type}
                        onChange={(e) => endpointForm.setData('endpoint_type', e.target.value)}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                        <option value="https">https</option>
                        <option value="http">http</option>
                        <option value="tls">tls</option>
                        <option value="tcp">tcp</option>
                    </select>
                    <input
                        type="text"
                        required
                        value={endpointForm.data.host}
                        onChange={(e) => endpointForm.setData('host', e.target.value)}
                        placeholder="example.com"
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                        type="number"
                        required
                        value={endpointForm.data.port}
                        onChange={(e) => endpointForm.setData('port', Number(e.target.value))}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                        type="text"
                        value={endpointForm.data.path}
                        onChange={(e) => endpointForm.setData('path', e.target.value)}
                        placeholder="/health"
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                        type="submit"
                        disabled={endpointForm.processing}
                        className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-600"
                    >
                        Add Endpoint
                    </button>
                </form>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                {endpoints.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400">No endpoints configured.</p>
                ) : (
                    <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                        {endpoints.map((ep) => (
                            <li
                                key={ep.id}
                                className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                            >
                                <div className="flex items-center gap-2.5">
                                    <span className="font-mono text-slate-900 dark:text-white">
                                        {ep.endpoint_type}://{ep.host}:{ep.port}
                                        {ep.path ?? ''}
                                    </span>
                                    <span
                                        className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-medium ${
                                            ep.enabled
                                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                                : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                        }`}
                                    >
                                        {ep.enabled ? 'Enabled' : 'Disabled'}
                                    </span>
                                </div>
                                {canManage && (
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => toggleEndpoint(ep.id)}
                                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                        >
                                            {ep.enabled ? 'Disable' : 'Enable'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => deleteEndpoint(ep.id)}
                                            className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
                                        >
                                            Delete
                                        </button>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
