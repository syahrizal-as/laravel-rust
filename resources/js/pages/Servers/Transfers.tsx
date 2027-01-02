import { Link, router } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DateRangePicker } from '../../components/DateRangePicker';
import { TransferGuide } from '../../components/TransferGuide';
import {
    formatBytes,
    TransferFileSummary,
    TransferRunFiles,
    type TransferFileCounts,
} from '../../components/TransferRunFiles';
import { TransferSettings } from '../../components/TransferSettings';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem, TransferCatalog, TransferRemoteCheck, TransferRemoteChecks } from '../../types';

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
    /** On a pending request's plan. */
    limit?: number | null;
    /** On a recorded run. */
    file_limit?: number | null;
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
    remoteChecks: TransferRemoteChecks;
    hostError: string | null;
    runs: TransferRunItem[];
    fileCounts: Record<string, TransferFileCounts>;
    isOwner: boolean;
    pendingRequests: PendingMove[];
}

interface PendingMove {
    id: number;
    payload: TransferPlan;
    expires_at: string;
    requested_by: string;
    can_decide: boolean;
    telegram_sent: boolean;
}

const POLL_INTERVAL_MS = 4000;

interface SourceAccess {
    writable: boolean;
    run_as: string;
    path: string;
    blocked_path?: string | null;
    owner?: string | null;
    fix?: string | null;
}

type SourceAccessCheck =
    | { state: 'checking' }
    | { state: 'done'; access: SourceAccess; blocker: string | null }
    | { state: 'error'; error: string };

interface TransferPreview {
    file_count: number;
    total_size_bytes: number;
    oldest_modtime: string | null;
    newest_modtime: string | null;
}

type SizeCheck =
    | { id: number; state: 'checking' }
    | { id: number; state: 'done'; preview: TransferPreview }
    | { id: number; state: 'error'; error: string };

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

/** The day on the server's own clock, which is the one the date filter goes by. */
function formatServerDay(modtime: string): string {
    return new Date(`${modtime.slice(0, 10)}T00:00:00Z`).toLocaleDateString('id-ID', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

function describePreview(preview: TransferPreview): string {
    if (preview.file_count === 0) return '0 file yang cocok dengan pilihan ini';
    return [
        `${preview.file_count.toLocaleString('id-ID')} file`,
        formatBytes(preview.total_size_bytes),
        preview.oldest_modtime && `tertua ${formatServerDay(preview.oldest_modtime)}`,
        preview.newest_modtime && `terbaru ${formatServerDay(preview.newest_modtime)}`,
    ]
        .filter(Boolean)
        .join(' • ');
}

function xsrfHeader(): Record<string, string> {
    const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
    return match ? { 'X-XSRF-TOKEN': decodeURIComponent(match[1]) } : {};
}

function dayAfter(date: string): string {
    const next = new Date(`${date}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
}

function describePicked(plan: TransferPlan): string {
    if (plan.file_list_id) return `daftar file ${plan.file_list_id}`;
    if (plan.date_from && plan.date_to) return `file diubah ${plan.date_from} s.d. ${plan.date_to}`;
    if (plan.date_from) return `file diubah sejak ${plan.date_from}`;
    if (plan.date_to) return `file diubah sampai ${plan.date_to}`;
    return 'semua file di folder';
}

function describeFilter(plan: TransferPlan): string {
    const limit = plan.limit ?? plan.file_limit;
    return limit ? `${describePicked(plan)}, maks. ${limit} file tertua` : describePicked(plan);
}

const MAX_LIMIT = 999_999;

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

function RunRow({ run, baseUrl, counts }: { run: TransferRunItem; baseUrl: string; counts?: TransferFileCounts }) {
    const [open, setOpen] = useState(false);
    const version = `${run.status}:${JSON.stringify(counts ?? {})}`;
    return (
        <details className="px-5 py-3 text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary className="cursor-pointer text-slate-700 dark:text-slate-200">
                <span className="inline-flex flex-wrap items-center gap-2 align-middle">
                    <StatusBadge status={run.status} />
                    <span className="font-semibold">{run.mode === 'move' ? 'Move' : 'Dry-Run'}</span>
                    <span className="font-mono break-all">
                        {run.source_path} → {run.remote_target}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                        {describeFilter(run)} · {formatWib(run.started_at)}
                    </span>
                    <TransferFileSummary counts={counts} />
                </span>
            </summary>
            <TransferRunFiles url={`${baseUrl}/${run.id}/files`} open={open} version={version} />
            <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] break-words whitespace-pre-wrap text-slate-300">
                {run.log_tail ?? 'Log belum tersedia.'}
            </pre>
        </details>
    );
}

function describeRemote(
    remote: TransferCatalog['remotes'][number],
    check: TransferRemoteCheck | null | undefined,
): string {
    const folder = remote.target.slice(remote.target.indexOf(':') + 1) || 'folder utama';
    const state = check ? (check.ok ? '' : ' (validasi gagal)') : ' (belum divalidasi)';
    return `${remote.id} → ${folder}${state}`;
}

export default function ServerTransfers({
    server,
    catalog,
    remoteChecks,
    hostError,
    runs,
    fileCounts,
    isOwner,
    pendingRequests,
}: TransfersProps) {
    const baseUrl = `/servers/${server.id}/transfers`;

    const [sourceId, setSourceId] = useState('');
    const [remoteId, setRemoteId] = useState('');
    const [fileListId, setFileListId] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [limit, setLimit] = useState('');
    const limitNumber = /^[1-9][0-9]*$/.test(limit) && Number(limit) <= MAX_LIMIT ? Number(limit) : null;
    const limitInvalid = limit !== '' && limitNumber === null;
    const [submitting, setSubmitting] = useState(false);
    const [confirmingMove, setConfirmingMove] = useState(false);
    const [deciding, setDeciding] = useState<{ id: number; decision: 'approve' | 'reject' } | null>(null);

    // Mini Terminal (Read-Only)
    const [termCwd, setTermCwd] = useState('/var/www');
    const [termInput, setTermInput] = useState('');
    const [termRunning, setTermRunning] = useState(false);
    const [termLines, setTermLines] = useState<Array<{ id: number; prompt?: string; text: string; isError?: boolean }>>(
        [
            {
                id: 1,
                text: `Safe Read-Only Terminal terhubung ke ${server.label} (${server.hostname}). Ketik "help" untuk daftar perintah (cd, ls, ll, pwd, du, df, stat, head, tail, clear).`,
            },
        ],
    );
    const [termHistory, setTermHistory] = useState<string[]>([]);
    const [historyIdx, setHistoryIdx] = useState<number>(-1);
    const termEndRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        termEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [termLines]);

    const runTerminalCommand = async (rawCommand?: string) => {
        const cmd = (rawCommand ?? termInput).trim();
        if (!cmd || termRunning) return;

        if (!rawCommand) {
            setTermInput('');
        }
        setTermHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 30));
        setHistoryIdx(-1);

        if (cmd === 'clear') {
            setTermLines([]);
            return;
        }

        const prompt = `ssh@${server.hostname}:${termCwd}$ ${cmd}`;
        setTermLines((prev) => [...prev, { id: Date.now(), prompt, text: '' }]);
        setTermRunning(true);

        try {
            const res = await fetch(`${baseUrl}/terminal`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    ...xsrfHeader(),
                },
                credentials: 'same-origin',
                body: JSON.stringify({ cwd: termCwd, command: cmd }),
            });

            if (!res.ok) {
                const msg =
                    res.status === 429 ? 'Terlalu banyak perintah, coba beberapa detik lagi.' : `HTTP ${res.status}`;
                setTermLines((prev) => [...prev, { id: Date.now() + 1, text: msg, isError: true }]);
                return;
            }

            const data = (await res.json()) as { ok: boolean; cwd?: string; output?: string };
            if (data.cwd) setTermCwd(data.cwd);
            if (data.output) {
                setTermLines((prev) => [...prev, { id: Date.now() + 2, text: data.output ?? '', isError: !data.ok }]);
            }
        } catch (err) {
            setTermLines((prev) => [
                ...prev,
                { id: Date.now() + 3, text: `Gagal menghubungi server: ${String(err)}`, isError: true },
            ]);
        } finally {
            setTermRunning(false);
        }
    };

    const [transfer, setTransfer] = useState<HostTransfer | null>(null);
    const [pollError, setPollError] = useState<string | null>(null);
    const [clearedRunId, setClearedRunId] = useState<string | null>(null);
    const logRef = useRef<HTMLPreElement>(null);
    const lastSeen = useRef<string | null>(null);

    const source = catalog.sources.find((s) => s.id === sourceId) ?? catalog.sources[0];
    const remotes = catalog.remotes.filter((r) => !source?.remotes.length || source.remotes.includes(r.id));
    // Checks made on this page are newer than the ones it was loaded with.
    const [newChecks, setNewChecks] = useState<TransferRemoteChecks>({});
    const checks = { ...remoteChecks, ...newChecks };
    const recordCheck = (id: string, check: TransferRemoteCheck | null) =>
        setNewChecks((all) => ({ ...all, [id]: check }));
    const usableRemotes = remotes.filter((r) => checks[r.id]?.ok !== false);
    // With several accounts the destination is always chosen by hand: a move must not land in
    // whichever account happens to come first.
    const remote = usableRemotes.find((r) => r.id === (remoteId || (remotes.length === 1 && remotes[0].id)));
    const fileList = catalog.file_lists.find((l) => l.id === fileListId);

    const [accessBySource, setAccessBySource] = useState<Record<string, SourceAccessCheck>>({});
    const sourceAccess = source ? accessBySource[source.id] : undefined;
    const moveBlocked = sourceAccess?.state === 'done' && sourceAccess.blocker !== null;

    const checkSourceAccess = useCallback(
        async (id: string, refresh = false) => {
            setAccessBySource((prev) => ({ ...prev, [id]: { state: 'checking' } }));
            let check: SourceAccessCheck;
            try {
                const res = await fetch(`${baseUrl}/sources/${encodeURIComponent(id)}${refresh ? '?refresh=1' : ''}`, {
                    headers: { Accept: 'application/json' },
                });
                if (!res.ok)
                    throw new Error(res.status === 429 ? 'Terlalu sering, coba lagi sebentar.' : `HTTP ${res.status}`);
                const body: { access?: SourceAccess; blocker?: string | null; error?: string } = await res.json();
                check = body.access
                    ? { state: 'done', access: body.access, blocker: body.blocker ?? null }
                    : { state: 'error', error: body.error ?? 'Balasan tidak dikenal.' };
            } catch (err) {
                check = { state: 'error', error: err instanceof Error ? err.message : String(err) };
            }
            setAccessBySource((prev) => ({ ...prev, [id]: check }));
        },
        [baseUrl],
    );

    // Once per source per visit; the server also caches the answer, so re-renders never reach SSH.
    useEffect(() => {
        if (hostError || !source || accessBySource[source.id]) return;
        void checkSourceAccess(source.id);
    }, [hostError, source, accessBySource, checkSourceAccess]);

    const [sizeCheck, setSizeCheck] = useState<SizeCheck | null>(null);
    const lastSizeCheckId = useRef(0);

    // Numbers for one choice must never stay on screen next to another.
    useEffect(() => setSizeCheck(null), [source?.id, remote?.id, fileListId, dateFrom, dateTo, limit]);

    const checkSize = async () => {
        const id = ++lastSizeCheckId.current;
        setSizeCheck({ id, state: 'checking' });
        let result: SizeCheck;
        try {
            const res = await fetch(`${baseUrl}/preview`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...xsrfHeader() },
                credentials: 'same-origin',
                body: JSON.stringify({
                    source_id: source?.id,
                    date_from: dateFrom || null,
                    date_to: dateTo || null,
                    limit: limitNumber,
                }),
            });
            if (!res.ok)
                throw new Error(res.status === 429 ? 'Terlalu sering, coba lagi sebentar.' : `HTTP ${res.status}`);
            const body: { preview?: TransferPreview; error?: string } = await res.json();
            result = body.preview
                ? { id, state: 'done', preview: body.preview }
                : { id, state: 'error', error: body.error ?? 'Balasan tidak dikenal.' };
        } catch (err) {
            result = { id, state: 'error', error: err instanceof Error ? err.message : String(err) };
        }
        // Dropped when the choice changed meanwhile, since that cleared this check.
        setSizeCheck((current) => (current?.id === id ? result : current));
    };

    const isRunning = transfer?.status === 'running';
    const ready = Boolean(source && remote) && !hostError && !limitInvalid;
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
                // A move changes what is in the folder, so an earlier count no longer holds.
                if (body.transfer.mode === 'move') setSizeCheck(null);
                router.reload({ only: ['runs', 'fileCounts', 'pendingRequests'] });
            } else if (body.transfer.status === 'running' && body.transfer.mode === 'move') {
                router.reload({ only: ['fileCounts'] });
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
                  '# 1. daftar file yang dipilih filter (dicatat sebagai log per file)',
                  [
                      'rclone lsjson -R --files-only',
                      source.path,
                      fileList && `--files-from ${fileList.path}`,
                      dateFrom && `--max-age ${dateFrom}`,
                      dateTo && `--min-age ${dayAfter(dateTo)}`,
                  ]
                      .filter(Boolean)
                      .join(' '),
                  ...(limitNumber
                      ? [`# 1b. urutkan ModTime dari yang tertua, ambil ${limitNumber} file pertama saja`]
                      : []),
                  limitNumber
                      ? '# 2. pindahkan persis daftar yang sudah dipotong itu'
                      : '# 2. pindahkan persis daftar itu',
                  `rclone move ${source.path} ${remote.target} --files-from-raw <daftar langkah 1> --use-json-log -v --stats=30s`,
              ].join('\n')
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
                limit: limitNumber,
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

    const decide = (id: number, decision: 'approve' | 'reject') => {
        setSubmitting(true);
        router.post(
            `/access/change-requests/${id}/${decision}`,
            {},
            {
                preserveScroll: true,
                preserveState: true,
                onFinish: () => {
                    setSubmitting(false);
                    setDeciding(null);
                    router.reload({ only: ['runs', 'fileCounts', 'pendingRequests'] });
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
                        <p className="mt-1">Jalankan langkah 1 pada panduan di bawah, lalu muat ulang halaman ini.</p>
                    </div>
                )}

                {pendingRequests.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                        <div className="font-semibold">Menunggu approval owner</div>
                        <ul className="mt-2 space-y-3">
                            {pendingRequests.map((req) => (
                                <li key={req.id} className="space-y-2">
                                    <div className="break-words">
                                        #{req.id} · {req.payload.source_path} → {req.payload.remote_target} (
                                        {describeFilter(req.payload)}) · diminta {req.requested_by} · berlaku sampai{' '}
                                        {formatWib(req.expires_at)}
                                    </div>
                                    {!req.telegram_sent && (
                                        <p className="font-medium text-rose-700 dark:text-rose-300">
                                            Notifikasi Telegram GAGAL terkirim, owner belum diberi tahu. Putuskan dari
                                            sini atau Access Control (dari IP yang sama dengan peminta).
                                        </p>
                                    )}
                                    {!req.can_decide ? (
                                        req.telegram_sent && (
                                            <p className="text-amber-700/80 dark:text-amber-200/70">
                                                Putuskan lewat Telegram. Di sini hanya owner dari IP yang sama dengan
                                                peminta yang bisa approve.
                                            </p>
                                        )
                                    ) : deciding?.id === req.id ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">
                                                {deciding.decision === 'approve'
                                                    ? 'Approve? Transfer langsung jalan dan file di server DIHAPUS setelah terkirim.'
                                                    : 'Tolak permintaan ini?'}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => decide(req.id, deciding.decision)}
                                                className={
                                                    deciding.decision === 'approve'
                                                        ? 'rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50'
                                                        : 'rounded bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500 disabled:opacity-50'
                                                }
                                            >
                                                {deciding.decision === 'approve' ? 'Ya, approve' : 'Ya, tolak'}
                                            </button>
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => setDeciding(null)}
                                                className="rounded border border-slate-400/40 px-2.5 py-1 font-medium hover:bg-slate-500/10 disabled:opacity-50"
                                            >
                                                Batal
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex gap-2">
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => setDeciding({ id: req.id, decision: 'approve' })}
                                                className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                                            >
                                                Approve
                                            </button>
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => setDeciding({ id: req.id, decision: 'reject' })}
                                                className="rounded border border-rose-500/40 px-2.5 py-1 font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                                            >
                                                Tolak
                                            </button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {source && sourceAccess?.state === 'done' && sourceAccess.blocker && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-800 dark:text-rose-200">
                        <div className="font-semibold">
                            ⚠️ Folder sumber ini dimiliki{' '}
                            <span className="font-mono">{sourceAccess.access.owner ?? 'user lain'}</span>, bukan{' '}
                            <span className="font-mono">{sourceAccess.access.run_as}</span>. File BISA disalin tapi
                            TIDAK BISA dihapus setelah pindah.
                        </div>
                        <p className="mt-1 break-words">
                            Folder yang bermasalah:{' '}
                            <span className="font-mono">
                                {sourceAccess.access.blocked_path ?? sourceAccess.access.path}
                            </span>
                            . Jalankan dulu di server sebelum memakai Start Move:
                        </p>
                        <pre className="mt-1.5 rounded-lg bg-slate-950 p-2 font-mono text-[11px] break-all whitespace-pre-wrap text-slate-200">
                            {sourceAccess.access.fix}
                        </pre>
                        <p className="mt-1.5">
                            Start Move dinonaktifkan sampai ini beres. Dry-Run tetap bisa dijalankan.
                        </p>
                        <button
                            type="button"
                            onClick={() => void checkSourceAccess(source.id, true)}
                            className="mt-2 rounded border border-rose-500/40 px-2.5 py-1 font-medium hover:bg-rose-500/10"
                        >
                            Cek ulang izin folder
                        </button>
                    </div>
                )}

                {source && sourceAccess?.state === 'error' && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                        <div className="font-semibold">Izin folder sumber belum bisa dicek</div>
                        <p className="mt-1 font-mono break-words">{sourceAccess.error}</p>
                        <button
                            type="button"
                            onClick={() => void checkSourceAccess(source.id, true)}
                            className="mt-2 rounded border border-amber-500/40 px-2.5 py-1 font-medium hover:bg-amber-500/10"
                        >
                            Cek ulang
                        </button>
                    </div>
                )}

                <div className="grid items-start gap-6 lg:grid-cols-2">
                    <section className={`${CARD} min-w-0 space-y-4 p-5`}>
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Kontrol Rclone</h2>

                        <label className={LABEL}>
                            Folder Sumber (di server)
                            <select
                                className={FIELD}
                                value={source?.id ?? ''}
                                disabled={!catalog.sources.length}
                                onChange={(e) => setSourceId(e.target.value)}
                            >
                                {!catalog.sources.length && <option value="">Belum ada folder</option>}
                                {catalog.sources.map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.path}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className={LABEL}>
                            Akun Google Drive Tujuan
                            <select
                                className={FIELD}
                                value={remote?.id ?? ''}
                                disabled={!remotes.length}
                                onChange={(e) => setRemoteId(e.target.value)}
                            >
                                {!remote && (
                                    <option value="">
                                        {!remotes.length
                                            ? 'Belum ada akun'
                                            : usableRemotes.length
                                              ? 'Pilih akun tujuan'
                                              : 'Tidak ada akun yang valid'}
                                    </option>
                                )}
                                {remotes.map((r) => (
                                    <option key={r.id} value={r.id} disabled={checks[r.id]?.ok === false}>
                                        {describeRemote(r, checks[r.id])}
                                    </option>
                                ))}
                            </select>
                            {remotes.length > usableRemotes.length && (
                                <span className="mt-1 block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                    Akun yang gagal validasi tidak bisa dipilih. Owner bisa menekan Validasi lagi di
                                    bagian Akun Google Drive.
                                </span>
                            )}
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
                            <div className={LABEL}>Filter Tanggal Diubah / modtime (opsional)</div>
                            <DateRangePicker
                                from={dateFrom}
                                to={dateTo}
                                disabled={fileListId !== ''}
                                onChange={(from, to) => {
                                    setDateFrom(from);
                                    setDateTo(to);
                                }}
                            />
                            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                Yang dipakai adalah <strong>modtime</strong>: tanggal terakhir isi file diubah, bukan
                                tanggal file dibuat. File lama yang baru diedit ikut tanggal editnya. Mengikuti jam
                                server. Rclone tidak bisa menggabungkan rentang tanggal dengan daftar file.
                            </p>
                        </div>

                        <label className={LABEL}>
                            Limit (jumlah file, kosongkan = semua)
                            <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={MAX_LIMIT}
                                step={1}
                                placeholder="Semua file"
                                className={FIELD}
                                value={limit}
                                onChange={(e) => setLimit(e.target.value.trim())}
                            />
                            <span className="mt-1 block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                {limitInvalid
                                    ? `Isi angka bulat 1 sampai ${MAX_LIMIT.toLocaleString('id-ID')}, atau kosongkan.`
                                    : limitNumber
                                      ? `Hanya ${limitNumber.toLocaleString('id-ID')} file dengan modtime TERTUA dari hasil filter di atas yang dipindah. Jalankan lagi untuk batch berikutnya.`
                                      : 'Kosong: semua file yang cocok filter dipindah sekaligus.'}
                            </span>
                        </label>

                        <div>
                            <div className={LABEL}>Pratinjau Perintah</div>
                            <pre className="mt-1.5 rounded-lg bg-slate-950 p-3 font-mono text-[11px] break-all whitespace-pre-wrap text-slate-200">
                                {preview}
                            </pre>
                        </div>

                        {sizeCheck && (
                            <p
                                role="status"
                                className={`text-xs font-medium break-words ${
                                    sizeCheck.state === 'error'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-slate-700 dark:text-slate-200'
                                }`}
                            >
                                {sizeCheck.state === 'checking' && 'Mengecek ukuran...'}
                                {sizeCheck.state === 'done' && describePreview(sizeCheck.preview)}
                                {sizeCheck.state === 'error' && `Ukuran belum bisa dicek: ${sizeCheck.error}`}
                            </p>
                        )}

                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                disabled={!ready || fileListId !== '' || sizeCheck?.state === 'checking'}
                                title={fileListId ? 'Cek Ukuran belum mendukung Daftar File' : undefined}
                                onClick={() => void checkSize()}
                                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                {sizeCheck?.state === 'checking' ? 'Mengecek...' : 'Cek Ukuran'}
                            </button>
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
                                disabled={!ready || submitting || isRunning || moveBlocked}
                                title={moveBlocked ? 'Folder sumber belum bisa dihapus oleh user rclone' : undefined}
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

                {isOwner && !hostError && (
                    <TransferSettings baseUrl={baseUrl} catalog={catalog} checks={checks} onCheck={recordCheck} />
                )}

                <TransferGuide defaultOpen={!source || !remotes.length || Boolean(hostError)} />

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
                            <RunRow key={run.id} run={run} baseUrl={baseUrl} counts={fileCounts[String(run.id)]} />
                        ))}
                    </div>
                </section>

                {/* Safe Read-Only Terminal */}
                <section className={CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                Explorer Terminal (Read-Only)
                            </h2>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Cek isi folder di server via SSH sebelum transfer. Path aktif:{' '}
                                <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                                    {termCwd}
                                </span>
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                disabled={termRunning}
                                onClick={() => void runTerminalCommand('cd /var/www')}
                                className="rounded border border-slate-300 px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                cd /var/www
                            </button>
                            <button
                                type="button"
                                disabled={termRunning}
                                onClick={() => void runTerminalCommand('ls -la')}
                                className="rounded border border-slate-300 px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                ls -la
                            </button>
                            <button
                                type="button"
                                disabled={termRunning}
                                onClick={() => void runTerminalCommand('df')}
                                className="rounded border border-slate-300 px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                df -h
                            </button>
                            <button
                                type="button"
                                disabled={termRunning}
                                onClick={() => setTermLines([])}
                                className="rounded border border-slate-300 px-2 py-1 font-mono text-[11px] text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                            >
                                clear
                            </button>
                        </div>
                    </div>
                    <div className="bg-slate-950 p-4 font-mono text-xs text-slate-200 rounded-b-xl">
                        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                            {termLines.map((line) => (
                                <div key={line.id}>
                                    {line.prompt && <div className="text-emerald-400 font-semibold">{line.prompt}</div>}
                                    {line.text && (
                                        <pre
                                            className={`whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed ${
                                                line.isError ? 'text-rose-400' : 'text-slate-300'
                                            }`}
                                        >
                                            {line.text}
                                        </pre>
                                    )}
                                </div>
                            ))}
                            <div ref={termEndRef} />
                        </div>
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void runTerminalCommand();
                            }}
                            className="mt-3 flex items-center gap-2 border-t border-slate-800 pt-2.5"
                        >
                            <span className="shrink-0 text-emerald-400 font-semibold">{termCwd}$</span>
                            <input
                                type="text"
                                value={termInput}
                                disabled={termRunning}
                                onChange={(e) => setTermInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'ArrowUp' && termHistory.length > 0) {
                                        e.preventDefault();
                                        const nextIdx = Math.min(historyIdx + 1, termHistory.length - 1);
                                        setHistoryIdx(nextIdx);
                                        setTermInput(termHistory[nextIdx]);
                                    } else if (e.key === 'ArrowDown') {
                                        e.preventDefault();
                                        if (historyIdx <= 0) {
                                            setHistoryIdx(-1);
                                            setTermInput('');
                                        } else {
                                            const nextIdx = historyIdx - 1;
                                            setHistoryIdx(nextIdx);
                                            setTermInput(termHistory[nextIdx]);
                                        }
                                    }
                                }}
                                placeholder="Ketik perintah (misal: cd /var/www lalu ls -la, atau help)..."
                                className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none disabled:opacity-50"
                            />
                            <button
                                type="submit"
                                disabled={termRunning || !termInput.trim()}
                                className="shrink-0 rounded bg-sky-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                            >
                                {termRunning ? '...' : 'Run'}
                            </button>
                        </form>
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
                                limit: limitNumber,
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
                                disabled={submitting || moveBlocked}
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
