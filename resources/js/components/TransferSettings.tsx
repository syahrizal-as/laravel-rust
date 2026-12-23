import { router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import type { TransferCatalog } from '../types';

interface TransferSettingsProps {
    baseUrl: string;
    catalog: TransferCatalog;
}

type CheckResult = { state: 'checking' } | { state: 'ok'; detail: string } | { state: 'error'; detail: string };

const CARD =
    'min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900';
const FIELD =
    'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 placeholder:text-slate-400 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-600';
const LABEL = 'block text-xs font-semibold text-slate-700 dark:text-slate-200';
const HINT = 'text-[11px] text-slate-500 dark:text-slate-400';
const PRIMARY = 'rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50';
const SECONDARY =
    'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';
const ERROR = 'text-xs break-words text-rose-600 dark:text-rose-400';
const EMPTY_REMOTE = { name: '', folder: '', client_id: '', client_secret: '', token: '' };

function formatGigabytes(bytes: number): string {
    return `${(bytes / 1024 ** 3).toLocaleString('id-ID', { maximumFractionDigits: 1 })} GB`;
}

function SourceSettings({ baseUrl, catalog }: TransferSettingsProps) {
    const form = useForm({ path: '' });

    const submit = (e: FormEvent) => {
        e.preventDefault();
        form.post(`${baseUrl}/sources`, { preserveScroll: true, preserveState: true, onSuccess: () => form.reset() });
    };

    const remove = (id: string, path: string) => {
        if (window.confirm(`Hapus ${path} dari daftar? File di server tidak ikut terhapus.`)) {
            router.delete(`${baseUrl}/sources/${id}`, { preserveScroll: true, preserveState: true });
        }
    };

    return (
        <section className={`${CARD} space-y-4`}>
            <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Folder Sumber</h2>
                <p className={`mt-0.5 ${HINT}`}>Folder di server yang boleh dipindah isinya ke Google Drive.</p>
            </div>

            <ul className="divide-y divide-slate-200 text-xs dark:divide-slate-800">
                {catalog.sources.map((source) => (
                    <li key={source.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0 font-mono break-all text-slate-800 dark:text-slate-100">
                            {source.path}
                        </span>
                        {source.managed ? (
                            <button type="button" className={SECONDARY} onClick={() => remove(source.id, source.path)}>
                                Hapus
                            </button>
                        ) : (
                            <span className={`shrink-0 ${HINT}`}>dari allowlist server</span>
                        )}
                    </li>
                ))}
                {!catalog.sources.length && <li className={`py-2 ${HINT}`}>Belum ada folder.</li>}
            </ul>

            {catalog.source_roots.length ? (
                <form onSubmit={submit} className="space-y-2">
                    <label className={LABEL}>
                        Tambah Folder
                        <input
                            className={`${FIELD} font-mono`}
                            value={form.data.path}
                            placeholder={`${catalog.source_roots[0]}/uploads/2025`}
                            onChange={(e) => form.setData('path', e.target.value)}
                        />
                    </label>
                    <p className={HINT}>
                        Harus berada di dalam <span className="font-mono">{catalog.source_roots.join(', ')}</span>.
                    </p>
                    {form.errors.path && <p className={ERROR}>{form.errors.path}</p>}
                    <button type="submit" className={PRIMARY} disabled={form.processing || !form.data.path.trim()}>
                        Tambah Folder
                    </button>
                </form>
            ) : (
                <p className={HINT}>
                    Server ini belum mengizinkan folder ditambah dari halaman. Jalankan langkah 1 pada panduan dengan
                    opsi <span className="font-mono">--allow-root</span>.
                </p>
            )}
        </section>
    );
}

function RemoteSettings({ baseUrl, catalog }: TransferSettingsProps) {
    const form = useForm(EMPTY_REMOTE);
    const [secretVisible, setSecretVisible] = useState(false);
    const [checks, setChecks] = useState<Record<string, CheckResult>>({});

    const editing = catalog.remotes.find((r) => r.managed && r.id === form.data.name.trim());
    const complete = editing || (form.data.client_id && form.data.client_secret && form.data.token);

    const check = async (id: string) => {
        const report = (result: CheckResult) => setChecks((all) => ({ ...all, [id]: result }));
        report({ state: 'checking' });
        try {
            const res = await fetch(`${baseUrl}/remotes/${id}`, { headers: { Accept: 'application/json' } });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const body: { quota?: { free: number | null }; error?: string } = await res.json();
            if (body.error) throw new Error(body.error);
            const free = body.quota?.free;
            report({
                state: 'ok',
                detail: typeof free === 'number' ? `Terhubung, sisa ${formatGigabytes(free)}` : 'Terhubung',
            });
        } catch (err) {
            report({ state: 'error', detail: err instanceof Error ? err.message : String(err) });
        }
    };

    const submit = (e: FormEvent) => {
        e.preventDefault();
        const id = form.data.name.trim();
        form.post(`${baseUrl}/remotes`, {
            preserveScroll: true,
            preserveState: true,
            onSuccess: () => {
                form.reset();
                setSecretVisible(false);
                void check(id);
            },
        });
    };

    const edit = (remote: TransferCatalog['remotes'][number]) => {
        form.clearErrors();
        form.setData({
            ...EMPTY_REMOTE,
            name: remote.id,
            folder: remote.target.slice(remote.id.length + 1),
            client_id: remote.client_id ?? '',
        });
    };

    const remove = (id: string) => {
        if (window.confirm(`Hapus remote ${id} beserta token-nya dari server? File di Google Drive tetap ada.`)) {
            router.delete(`${baseUrl}/remotes/${id}`, { preserveScroll: true, preserveState: true });
        }
    };

    return (
        <section className={`${CARD} space-y-4`}>
            <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Akun Google Drive</h2>
                <p className={`mt-0.5 ${HINT}`}>
                    Kredensial disimpan di server ini saja, tidak di JagaServer, dan tidak pernah ditampilkan lagi.
                </p>
            </div>

            <ul className="divide-y divide-slate-200 text-xs dark:divide-slate-800">
                {catalog.remotes.map((remote) => {
                    const result = checks[remote.id];
                    return (
                        <li key={remote.id} className="space-y-1.5 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="min-w-0 font-mono break-all text-slate-800 dark:text-slate-100">
                                    {remote.target}
                                </span>
                                <span className="flex flex-wrap gap-1.5">
                                    <button
                                        type="button"
                                        className={SECONDARY}
                                        disabled={result?.state === 'checking'}
                                        onClick={() => void check(remote.id)}
                                    >
                                        {result?.state === 'checking' ? 'Memeriksa…' : 'Validasi'}
                                    </button>
                                    {remote.managed && (
                                        <>
                                            <button type="button" className={SECONDARY} onClick={() => edit(remote)}>
                                                Ubah
                                            </button>
                                            <button
                                                type="button"
                                                className={SECONDARY}
                                                onClick={() => remove(remote.id)}
                                            >
                                                Hapus
                                            </button>
                                        </>
                                    )}
                                </span>
                            </div>
                            {result?.state === 'ok' && (
                                <p className="text-emerald-700 dark:text-emerald-400">{result.detail}</p>
                            )}
                            {result?.state === 'error' && <p className={ERROR}>{result.detail}</p>}
                        </li>
                    );
                })}
                {!catalog.remotes.length && <li className={`py-2 ${HINT}`}>Belum ada akun Google Drive.</li>}
            </ul>

            <form onSubmit={submit} className="space-y-3" autoComplete="off">
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className={LABEL}>
                        Nama Remote
                        <input
                            className={FIELD}
                            value={form.data.name}
                            placeholder="gdrive_panen"
                            onChange={(e) => form.setData('name', e.target.value)}
                        />
                    </label>
                    <label className={LABEL}>
                        Folder di Drive (opsional)
                        <input
                            className={FIELD}
                            value={form.data.folder}
                            placeholder="Arsip/2025"
                            onChange={(e) => form.setData('folder', e.target.value)}
                        />
                    </label>
                </div>
                <label className={LABEL}>
                    Google Drive Client ID
                    <input
                        className={FIELD}
                        value={form.data.client_id}
                        placeholder="1234567890-xxxx.apps.googleusercontent.com"
                        onChange={(e) => form.setData('client_id', e.target.value)}
                    />
                </label>
                <div>
                    <label className={LABEL} htmlFor="transfer-client-secret">
                        Google Drive Client Secret
                    </label>
                    <div className="flex items-end gap-2">
                        <input
                            id="transfer-client-secret"
                            type={secretVisible ? 'text' : 'password'}
                            autoComplete="new-password"
                            className={FIELD}
                            value={form.data.client_secret}
                            placeholder={editing ? 'Kosongkan jika tidak diganti' : 'GOCSPX-…'}
                            onChange={(e) => form.setData('client_secret', e.target.value)}
                        />
                        <button
                            type="button"
                            className={`${SECONDARY} py-2.5`}
                            aria-pressed={secretVisible}
                            onClick={() => setSecretVisible(!secretVisible)}
                        >
                            {secretVisible ? 'Tutup' : 'Lihat'}
                        </button>
                    </div>
                </div>
                <label className={LABEL}>
                    OAuth2 Token JSON
                    <textarea
                        rows={3}
                        spellCheck={false}
                        className={`${FIELD} font-mono text-xs`}
                        value={form.data.token}
                        placeholder={
                            editing
                                ? 'Kosongkan jika tidak diganti'
                                : '{"access_token":"…","token_type":"Bearer","refresh_token":"…","expiry":"…"}'
                        }
                        onChange={(e) => form.setData('token', e.target.value)}
                    />
                </label>
                <p className={HINT}>Cara mendapatkan ketiganya ada di langkah 2 dan 3 pada panduan.</p>
                {Object.entries(form.errors).map(([field, message]) => (
                    <p key={field} className={ERROR}>
                        {message}
                    </p>
                ))}
                <button
                    type="submit"
                    className={PRIMARY}
                    disabled={form.processing || !form.data.name.trim() || !complete}
                >
                    {form.processing ? 'Menyimpan…' : editing ? 'Simpan Perubahan & Validasi' : 'Simpan & Validasi'}
                </button>
            </form>
        </section>
    );
}

export function TransferSettings(props: TransferSettingsProps) {
    return (
        <div className="grid items-start gap-6 lg:grid-cols-2">
            <SourceSettings {...props} />
            <RemoteSettings {...props} />
        </div>
    );
}
