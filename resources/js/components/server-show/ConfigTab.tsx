import type { InertiaFormProps } from '@inertiajs/react';
import type { FormEvent } from 'react';
import { S3ConfigFields } from '../S3ConfigFields';
import type { ServerItem } from '../../types';
import type { DeleteServerFormData, ServerUpdateFormData } from './types';

interface ConfigTabProps {
    server: ServerItem;
    canManage: boolean;
    updateForm: InertiaFormProps<ServerUpdateFormData>;
    submitUpdate: (e: FormEvent) => void;
    deleteForm: InertiaFormProps<DeleteServerFormData>;
    submitDelete: (e: FormEvent) => void;
    showDelete: boolean;
    setShowDelete: (show: boolean) => void;
}

export function ConfigTab(props: ConfigTabProps) {
    const { server, canManage, updateForm, submitUpdate, deleteForm, submitDelete, showDelete, setShowDelete } = props;

    return (
        <div className="space-y-6">
            <form
                onSubmit={submitUpdate}
                className="grid gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-2"
            >
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">Server Name (Label)</label>
                    <input
                        type="text"
                        required
                        disabled={!canManage}
                        value={updateForm.data.label}
                        onChange={(e) => updateForm.setData('label', e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    {updateForm.errors.label && (
                        <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">{updateForm.errors.label}</p>
                    )}
                </div>
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">Provider</label>
                    <input
                        type="text"
                        required
                        disabled={!canManage}
                        value={updateForm.data.provider}
                        onChange={(e) => updateForm.setData('provider', e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    {updateForm.errors.provider && (
                        <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">{updateForm.errors.provider}</p>
                    )}
                </div>
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">Hostname / IP</label>
                    <input
                        type="text"
                        required
                        disabled={!canManage}
                        value={updateForm.data.hostname}
                        onChange={(e) => updateForm.setData('hostname', e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    {updateForm.errors.hostname && (
                        <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">{updateForm.errors.hostname}</p>
                    )}
                </div>
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">Environment</label>
                    <select
                        disabled={!canManage}
                        value={updateForm.data.environment}
                        onChange={(e) => updateForm.setData('environment', e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                        <option value="production">production</option>
                        <option value="staging">staging</option>
                        <option value="development">development</option>
                    </select>
                </div>
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">Lifecycle Status</label>
                    <select
                        disabled={!canManage}
                        value={updateForm.data.lifecycle_status}
                        onChange={(e) =>
                            updateForm.setData('lifecycle_status', e.target.value as ServerItem['lifecycle_status'])
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                        <option value="active">active</option>
                        <option value="maintenance">maintenance</option>
                        <option value="retired">retired</option>
                        <option value="unknown">unknown</option>
                    </select>
                </div>
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">Collector Method</label>
                    <select
                        disabled={!canManage}
                        value={updateForm.data.collector_type}
                        onChange={(e) => updateForm.setData('collector_type', e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                        <option value="ssh">ssh (read-only allowlist)</option>
                        <option value="http_only">http_only</option>
                        <option value="s3">s3 (object storage)</option>
                    </select>
                </div>
                <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400">
                        Secret Reference (must use file://)
                    </label>
                    <input
                        type="text"
                        disabled={!canManage}
                        value={updateForm.data.secret_reference}
                        placeholder={
                            updateForm.data.collector_type === 's3'
                                ? 'file:///etc/jagaserver/secrets/idcloud-serverekauto.json'
                                : 'file:///home/jagaserver/.ssh/id_ed25519_jagaserver'
                        }
                        onChange={(e) => updateForm.setData('secret_reference', e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    {updateForm.errors.secret_reference && (
                        <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                            {updateForm.errors.secret_reference}
                        </p>
                    )}
                </div>
                {updateForm.data.collector_type === 'ssh' && (
                    <>
                        <div>
                            <label className="block text-xs text-slate-500 dark:text-slate-400">SSH Port</label>
                            <input
                                type="number"
                                min={1}
                                max={65535}
                                placeholder="22"
                                disabled={!canManage}
                                value={updateForm.data.ssh_port}
                                onChange={(e) => updateForm.setData('ssh_port', e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            {updateForm.errors.ssh_port && (
                                <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                    {updateForm.errors.ssh_port}
                                </p>
                            )}
                        </div>
                        <div>
                            <label className="block text-xs text-slate-500 dark:text-slate-400">SSH User</label>
                            <input
                                type="text"
                                placeholder="sentinel_ro"
                                disabled={!canManage}
                                value={updateForm.data.ssh_user}
                                onChange={(e) => updateForm.setData('ssh_user', e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            {updateForm.errors.ssh_user && (
                                <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                    {updateForm.errors.ssh_user}
                                </p>
                            )}
                        </div>
                    </>
                )}
                {updateForm.data.collector_type === 's3' && (
                    <div className="md:col-span-2">
                        <S3ConfigFields
                            value={updateForm.data.s3_config}
                            onChange={(next) => updateForm.setData('s3_config', next)}
                            disabled={!canManage}
                            error={(updateForm.errors as Record<string, string | undefined>).s3_config}
                        />
                    </div>
                )}
                {canManage && (
                    <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs">
                            {updateForm.recentlySuccessful && (
                                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                                    ✓ Configuration saved.
                                </span>
                            )}
                            {Object.keys(updateForm.errors).length > 0 && (
                                <span className="font-medium text-rose-500 dark:text-rose-400">
                                    Failed to save: {Object.values(updateForm.errors).join(', ')}
                                </span>
                            )}
                        </div>
                        <button
                            type="submit"
                            disabled={updateForm.processing}
                            className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                        >
                            {updateForm.processing ? 'Saving...' : 'Save Configuration'}
                        </button>
                    </div>
                )}
            </form>

            {canManage && (
                <section className="rounded-xl border border-rose-200 bg-rose-50/60 p-6 dark:border-rose-900/60 dark:bg-rose-950/20">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-300">Hapus Server</h3>
                            <p className="mt-1 max-w-xl text-xs text-slate-600 dark:text-slate-400">
                                Menghapus server beserta seluruh check, hasil probe, alert, endpoint, token ingest, dan
                                riwayat domain-nya. Tindakan ini tidak bisa dibatalkan. Jika hanya ingin berhenti
                                memantau, ubah Lifecycle Status menjadi <code>retired</code>.
                            </p>
                        </div>
                        {!showDelete && (
                            <button
                                type="button"
                                onClick={() => setShowDelete(true)}
                                className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-300 dark:hover:bg-rose-950/40"
                            >
                                Hapus server…
                            </button>
                        )}
                    </div>
                    {showDelete && (
                        <form onSubmit={submitDelete} className="mt-4 space-y-3">
                            <label className="block text-xs text-slate-600 dark:text-slate-300">
                                Ketik <span className="font-mono font-semibold">{server.label}</span> untuk konfirmasi
                            </label>
                            <input
                                type="text"
                                autoFocus
                                value={deleteForm.data.confirm_label}
                                onChange={(e) => deleteForm.setData('confirm_label', e.target.value)}
                                className="w-full max-w-md rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-rose-800 dark:bg-slate-950 dark:text-white"
                            />
                            {deleteForm.errors.confirm_label && (
                                <p className="text-xs text-rose-500 dark:text-rose-400">
                                    {deleteForm.errors.confirm_label}
                                </p>
                            )}
                            <div className="flex gap-2">
                                <button
                                    type="submit"
                                    disabled={
                                        deleteForm.processing || deleteForm.data.confirm_label.trim() !== server.label
                                    }
                                    className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                                >
                                    {deleteForm.processing ? 'Menghapus...' : 'Hapus permanen'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowDelete(false);
                                        deleteForm.reset();
                                        deleteForm.clearErrors();
                                    }}
                                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                    Batal
                                </button>
                            </div>
                        </form>
                    )}
                </section>
            )}
        </div>
    );
}
