import { Link, router } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

interface TransferCatalog {
    sources: { id: string; path: string; remotes: string[] }[];
    remotes: { id: string; target: string }[];
    file_lists: { id: string; path: string }[];
}

interface HostTransfer {
    status: string;
    run_id: string | null;
    mode: string | null;
    log_path: string | null;
    log: string;
}

interface TransferPlan {
    source_path: string;
    remote_target: string;
    file_list_id: string | null;
    date_from: string | null;
    date_to: string | null;
}

interface TransferRunItem extends TransferPlan {
    id: number;
    mode: string;
    status: string;
    exit_code: number | null;
    log_tail: string | null;
    started_at: string;
    finished_at: string | null;
}

interface TransfersProps {
    server: ServerItem;
    catalog: TransferCatalog;
    hostError: string | null;
    runs: TransferRunItem[];
    pendingRequests: { id: number; payload: TransferPlan; expires_at: string }[];
}

const POLL_INTERVAL_MS = 4000;

const STATUS_LABELS: Record<string, string> = {
    idle: 'Idle',
    running: 'Berjalan',
    ok: 'Sukses',
    failed: 'Gagal',
    stopped: 'Dihentikan',
    interrupted: 'Terputus',
};

const STATUS_STYLES: Record<string, string> = {
    running: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    failed: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    interrupted: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    stopped: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
};

const CARD = 'rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900';
const FIELD =
    'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-white';
const LABEL = 'block text-xs font-semibold text-slate-700 dark:text-slate-200';

function formatWib(raw: string | null): string {
    if (!raw) return '-';
    return `${new Date(raw).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'short',
    })} WIB`;
}

function dayAfter(date: string): string {
    const next = new Date(`${date}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
}

function describeFilter(plan: TransferPlan): string {
    if (plan.file_list_id) return `daftar file ${plan.file_list_id}`;
    if (plan.date_from && plan.date_to) return `file ${plan.date_from} s.d. ${plan.date_to}`;
    if (plan.date_from) return `file sejak ${plan.date_from}`;
    if (plan.date_to) return `file sampai ${plan.date_to}`;
    return 'semua file di folder';
}

function StatusBadge({ status }: { status: string }) {
    return (
        <span
            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                STATUS_STYLES[status] ??
                'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
        >
            {STATUS_LABELS[status] ?? status}
        </span>
    );
}

export default function ServerTransfers({ server, catalog, hostError, runs, pendingRequests }: TransfersProps) {
    const baseUrl = `/servers/${server.id}/transfers`;

    const [sourceId, setSourceId] = useState(catalog.sources[0]?.id ?? '');
    const [remoteId, setRemoteId] = useState('');
    const [fileListId, setFileListId] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [confirmingMove, setConfirmingMove] = useState(false);

    const [transfer, setTransfer] = useState<HostTransfer | null>(null);
    const [pollError, setPollError] = useState<string | null>(null);
    const [clearedRunId, setClearedRunId] = useState<string | null>(null);
    const logRef = useRef<HTMLPreElement>(null);
    const lastSeen = useRef<string | null>(null);

    const source = catalog.sources.find((s) => s.id === sourceId);
    const remotes = catalog.remotes.filter((r) => !source?.remotes.length || source.remotes.includes(r.id));
    const remote = remotes.find((r) => r.id === remoteId) ?? remotes[0];
    const fileList = catalog.file_lists.find((l) => l.id === fileListId);

    const isRunning = transfer?.status === 'running';
    const ready = Boolean(source && remote) && !hostError;
    const logCleared = clearedRunId !== null && clearedRunId === transfer?.run_id;

    const refresh = useCallback(async () => {
        try {
            const res = await fetch(`${baseUrl}/current`, { headers: { Accept: 'application/json' } });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const body: { transfer?: HostTransfer; error?: string } = await res.json();
            setPollError(body.error ?? null);
            if (!body.transfer) return;
            setTransfer(body.transfer);
            const seen = `${body.transfer.run_id}:${body.transfer.status}`;
            if (lastSeen.current !== null && lastSeen.current !== seen) {
                router.reload({ only: ['runs', 'pendingRequests'] });
            }
            lastSeen.current = seen;
        } catch (err) {
            setPollError(err instanceof Error ? err.message : String(err));
        }
    }, [baseUrl]);

    useEffect(() => {
        if (hostError) return;
        let timer: ReturnType<typeof setTimeout>;
        let active = true;
        // Chained rather than setInterval, so slow SSH calls never pile up.
        const poll = async () => {
            await refresh();
            if (active) timer = setTimeout(poll, POLL_INTERVAL_MS);
        };
        void poll();
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [hostError, refresh]);

    useEffect(() => {
        logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
    }, [transfer?.log]);

    const preview =
        source && remote
            ? [
                  'rclone move',
                  source.path,
                  remote.target,
                  fileList && `--files-from ${fileList.path}`,
                  dateFrom && `--max-age ${dateFrom}`,
                  dateTo && `--min-age ${dayAfter(dateTo)}`,
                  '-v --stats=30s',
              ]
                  .filter(Boolean)
                  .join(' ')
            : '-';

    const submit = (mode: 'dry-run' | 'move') => {
        setSubmitting(true);
        router.post(
            baseUrl,
            {
                source_id: source?.id,
                remote_id: remote?.id,
                file_list_id: fileListId || null,
                date_from: dateFrom || null,
                date_to: dateTo || null,
                mode,
                confirm: mode === 'move',
            },
            {
                preserveScroll: true,
                preserveState: true,
                onFinish: () => {
                    setSubmitting(false);
                    setConfirmingMove(false);
                    void refresh();
                },
            },
        );
    };

    const stop = () => {
        setSubmitting(true);
        router.delete(`${baseUrl}/current`, {
            preserveScroll: true,
            preserveState: true,
            onFinish: () => {
                setSubmitting(false);
                void refresh();
            },
        });
    };

    return (
        <AppLayout title={`Pindah ke GDrive — ${server.label}`}>
            <div className="space-y-6">
                <div>
                    <Link
                        href={`/servers/${server.id}`}
                        className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                        ← Kembali ke {server.label}
                    </Link>
                    <h1 className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">
                        Pindah File ke Google Drive — {server.label}
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Folder dan tujuan hanya dari allowlist di server, tanpa perintah bebas.
                    </p>
                </div>

                {hostError && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                        <div className="font-semibold">Fitur ini belum siap di server ini</div>
                        <p className="mt-1 font-mono">{hostError}</p>
                        <p className="mt-1">Ikuti panduan pemasangan di ops/transfer/README.md.</p>
                    </div>
                )}

                {pendingRequests.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                        <div className="font-semibold">Menunggu approval owner di Telegram atau Access Control</div>
                        <ul className="mt-2 space-y-1">
                            {pendingRequests.map((req) => (
                                <li key={req.id} className="break-words">
                                    #{req.id} · {req.payload.source_path} → {req.payload.remote_target} (
                                    {describeFilter(req.payload)}) · berlaku sampai {formatWib(req.expires_at)}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <div className="grid items-start gap-6 lg:grid-cols-2">
                    <section className={`${CARD} min-w-0 space-y-4 p-5`}>
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Kontrol Rclone</h2>

                        <label className={LABEL}>
                            Folder Sumber (di server)
                            <select
                                className={FIELD}
                                value={sourceId}
                                disabled={!catalog.sources.length}
                                onChange={(e) => setSourceId(e.target.value)}
                            >
                                {catalog.sources.map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.path}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className={LABEL}>
                            Remote Tujuan
                            <select
                                className={FIELD}
                                value={remote?.id ?? ''}
                                disabled={!remotes.length}
                                onChange={(e) => setRemoteId(e.target.value)}
                            >
                                {remotes.map((r) => (
                                    <option key={r.id} value={r.id}>
                                        {r.target}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className={LABEL}>
                            Daftar File --files-from (opsional)
                            <select
                                className={FIELD}
                                value={fileListId}
                                disabled={Boolean(dateFrom || dateTo)}
                                onChange={(e) => setFileListId(e.target.value)}
                            >
                                <option value="">Tidak dipakai</option>
                                {catalog.file_lists.map((l) => (
                                    <option key={l.id} value={l.id}>
                                        {l.path}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <div>
                            <div className="grid grid-cols-2 gap-3">
                                <label className={LABEL}>
                                    Dari Tanggal (opsional)
                                    <input
                                        type="date"
                                        className={FIELD}
                                        value={dateFrom}
                                        max={dateTo || undefined}
                                        disabled={fileListId !== ''}
                                        onChange={(e) => setDateFrom(e.target.value)}
                                    />
                                </label>
                                <label className={LABEL}>
                                    Sampai Tanggal (opsional)
                                    <input
                                        type="date"
                                        className={FIELD}
                                        value={dateTo}
                                        min={dateFrom || undefined}
                                        disabled={fileListId !== ''}
                                        onChange={(e) => setDateTo(e.target.value)}
                                    />
                                </label>
                            </div>
                            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                Memakai tanggal terakhir file diubah, sesuai jam server. Rclone tidak bisa menggabungkan
                                rentang tanggal dengan daftar file.
                            </p>
                        </div>

                        <div>
                            <div className={LABEL}>Pratinjau Perintah</div>
                            <pre className="mt-1.5 rounded-lg bg-slate-950 p-3 font-mono text-[11px] break-all whitespace-pre-wrap text-slate-200">
                                {preview}
                            </pre>
                        </div>

                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                disabled={!ready || submitting || isRunning}
                                onClick={() => submit('dry-run')}
                                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                            >
                                Jalankan Dry-Run
                            </button>
                            <button
                                type="button"
                                disabled={!ready || submitting || isRunning}
                                onClick={() => setConfirmingMove(true)}
                                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                            >
                                Start Move
                            </button>
                            <button
                                type="button"
                                disabled={!isRunning || submitting}
                                onClick={stop}
                                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                                Stop
                            </button>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Start Move butuh Dry-Run sukses dengan pilihan yang sama dalam 24 jam terakhir, lalu
                            approval owner.
                        </p>
                    </section>

                    <section className={`${CARD} min-w-0 p-5`}>
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Live Log</h2>
                        <p className="mt-0.5 font-mono text-[11px] break-all text-slate-500 dark:text-slate-400">
                            {transfer?.log_path ?? 'Belum ada log'}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                            <StatusBadge status={transfer?.status ?? 'idle'} />
                            {transfer?.mode && (
                                <span className="text-xs text-slate-500 dark:text-slate-400">
                                    {transfer.mode === 'move' ? 'Move' : 'Dry-Run'}
                                </span>
                            )}
                            <button
                                type="button"
                                disabled={!transfer?.run_id || logCleared}
                                onClick={() => setClearedRunId(transfer?.run_id ?? null)}
                                className="ml-auto rounded-lg border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Bersihkan Tampilan
                            </button>
                        </div>
                        {pollError && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{pollError}</p>}
                        <pre
                            ref={logRef}
                            className="mt-3 h-96 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] break-words whitespace-pre-wrap text-slate-300"
                        >
                            {(!logCleared && transfer?.log) || 'Menunggu Dry-Run atau Start Move.'}
                        </pre>
                    </section>
                </div>

                <section className={CARD}>
                    <h2 className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
                        Riwayat (10 Terakhir)
                    </h2>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {runs.length === 0 && (
                            <p className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                                Belum ada transfer di server ini.
                            </p>
                        )}
                        {runs.map((run) => (
                            <details key={run.id} className="px-5 py-3 text-xs">
                                <summary className="cursor-pointer text-slate-700 dark:text-slate-200">
                                    <span className="inline-flex flex-wrap items-center gap-2 align-middle">
                                        <StatusBadge status={run.status} />
                                        <span className="font-semibold">
                                            {run.mode === 'move' ? 'Move' : 'Dry-Run'}
                                        </span>
                                        <span className="font-mono break-all">
                                            {run.source_path} → {run.remote_target}
                                        </span>
                                        <span className="text-slate-500 dark:text-slate-400">
                                            {describeFilter(run)} · {formatWib(run.started_at)}
                                        </span>
                                    </span>
                                </summary>
                                <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] break-words whitespace-pre-wrap text-slate-300">
                                    {run.log_tail ?? 'Log belum tersedia.'}
                                </pre>
                            </details>
                        ))}
                    </div>
                </section>
            </div>

            {confirmingMove && source && remote && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
                    onClick={() => setConfirmingMove(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                            Pindahkan file ke Google Drive?
                        </h3>
                        <p className="mt-2 text-xs break-words text-slate-600 dark:text-slate-300">
                            File di <span className="font-mono font-semibold">{source.path}</span> akan{' '}
                            <span className="font-semibold text-rose-600 dark:text-rose-400">dihapus dari server</span>{' '}
                            setelah berhasil terkirim ke{' '}
                            <span className="font-mono font-semibold">{remote.target}</span>. Aplikasi yang masih
                            membaca file dari folder ini tidak akan menemukannya lagi.
                        </p>
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                            Cakupan:{' '}
                            {describeFilter({
                                source_path: source.path,
                                remote_target: remote.target,
                                file_list_id: fileListId || null,
                                date_from: dateFrom || null,
                                date_to: dateTo || null,
                            })}
                            .
                        </p>
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setConfirmingMove(false)}
                                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                disabled={submitting}
                                onClick={() => submit('move')}
                                className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                            >
                                Kirim Permintaan Approval
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </AppLayout>
    );
}
