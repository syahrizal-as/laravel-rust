import type { InertiaFormProps } from '@inertiajs/react';
import type { FormEvent } from 'react';
import type { MaintenanceWindowItem } from '../../types';
import { formatObservedWib } from './format';
import type { MaintenanceFormData } from './types';

interface MaintenanceTabProps {
    maintenanceWindows: MaintenanceWindowItem[];
    canManageMaintenance: boolean;
    maintenanceForm: InertiaFormProps<MaintenanceFormData>;
    submitMaintenance: (e: FormEvent) => void;
}

export function MaintenanceTab(props: MaintenanceTabProps) {
    const { maintenanceWindows, canManageMaintenance, maintenanceForm, submitMaintenance } = props;

    return (
        <div className="space-y-6">
            {canManageMaintenance && (
                <form
                    onSubmit={submitMaintenance}
                    className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-3"
                >
                    <input
                        type="text"
                        required
                        value={maintenanceForm.data.reason}
                        onChange={(e) => maintenanceForm.setData('reason', e.target.value)}
                        placeholder="Maintenance reason (required)"
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                        type="text"
                        required
                        value={maintenanceForm.data.starts_at}
                        onChange={(e) => maintenanceForm.setData('starts_at', e.target.value)}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                        type="text"
                        required
                        value={maintenanceForm.data.ends_at}
                        onChange={(e) => maintenanceForm.setData('ends_at', e.target.value)}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <div className="md:col-span-3 flex justify-end">
                        <button
                            type="submit"
                            disabled={maintenanceForm.processing}
                            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500"
                        >
                            Schedule Maintenance
                        </button>
                    </div>
                </form>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                {maintenanceWindows.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400">No maintenance windows recorded.</p>
                ) : (
                    <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                        {maintenanceWindows.map((win) => (
                            <li key={win.id} className="py-3 text-sm">
                                <div className="font-medium text-slate-900 dark:text-white">{win.reason}</div>
                                <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                                    {formatObservedWib(win.starts_at)} → {formatObservedWib(win.ends_at)}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
