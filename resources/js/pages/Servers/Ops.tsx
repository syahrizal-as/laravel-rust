import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

interface OpsAppInfo {
    id: string;
    path: string;
    branch: string;
    ops?: string[];
}

interface OpsExecutionItem {
    id: number;
    server_id: number;
    user_id: number | null;
    app_id: string;
    app_path: string;
    op: string;
    status: string;
    exit_code: number | null;
    stdout_tail: string | null;
    stderr_tail: string | null;
    duration_ms: number | null;
    requested_at: string;
    executed_at: string | null;
}

interface PendingOpsRequest {
    id: number;
    payload: {
        app_id?: string;
        app_path?: string;
        branch?: string;
        op?: string;
    };
    status: string;
    expires_at: string;
    created_at: string;
}

interface ServerOpsProps {
    server: ServerItem;
    apps: OpsAppInfo[];
    ops: string[];
    readOnlyOps: string[];
    opsError: string | null;
    executions: OpsExecutionItem[];
    pendingRequests: PendingOpsRequest[];
}

function formatWib(raw: string | null | undefined): string {
    if (!raw) return '-';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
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

export default function ServerOps({
    server,
    apps,
    ops,
    readOnlyOps,
    opsError,
    executions,
    pendingRequests,
}: ServerOpsProps) {
    const [runningKey, setRunningKey] = useState<string | null>(null);
    const [writeConfirm, setWriteConfirm] = useState<{ app: OpsAppInfo; op: string } | null>(null);

    const isReadOnlyOp = (opName: string) =>
        readOnlyOps.length > 0 ? readOnlyOps.includes(opName) : opName === 'status' || opName === 'log';

    const runOp = (appId: string, op: string, confirm = false) => {
        setRunningKey(`${appId}:${op}`);
        router.post(
            `/servers/${server.id}/ops/run`,
            { app_id: appId, op, confirm },
            {
                preserveScroll: true,
                onFinish: () => {
                    setRunningKey(null);
                    setWriteConfirm(null);
                },
            },
        );
    };

    const availableOps = ops.length > 0 ? ops : ['status', 'log', 'pull'];

    return (
        <AppLayout title={`Ops Git — ${server.label}`}>
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <Link
                            href={`/servers/${server.id}`}
                            className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                        >
                            ← Kembali ke {server.label}
                        </Link>
                        <h1 className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">
                            Ops Git Terbatas — {server.label}
                        </h1>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {server.hostname} · Allowlist via sentinel-gateway (tanpa shell bebas / PTY)
                        </p>
                    </div>
                </div>

                {opsError && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                        <div className="font-semibold">Ops belum tersedia pada host ini</div>
                        <p className="mt-1 font-mono">{opsError}</p>
                    </div>
                )}

                {pendingRequests.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                        <div className="font-semibold">
                            Menunggu Approval Telegram (berlaku 15 menit): {pendingRequests.length} permintaan
                        </div>
                        <ul className="mt-2 space-y-1 font-mono">
                            {pendingRequests.map((req) => (
                                <li key={req.id}>
                                    #{req.id} · {req.payload.app_id ?? '-'} ({req.payload.op ?? 'pull'}) · kedaluwarsa{' '}
                                    {formatWib(req.expires_at)}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {/* Registered Apps */}
                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Aplikasi Terdaftar ({apps.length})
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            Operasi read-only (`status`, `log`) langsung dieksekusi; operasi write (`pull`, `deploy`)
                            membutuhkan approval Telegram owner (15 menit).
                        </p>
                    </div>

                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {apps.length === 0 ? (
                            <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                                Tidak ada app terdaftar di `/etc/jagaserver/ops-allowlist.json`.
                            </div>
                        ) : (
                            apps.map((app) => (
                                <div
                                    key={app.id}
                                    className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                                >
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                                {app.id}
                                            </span>
                                            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                                {app.branch}
                                            </span>
                                        </div>
                                        <div className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                                            {app.path}
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                        {(app.ops && app.ops.length > 0 ? app.ops : availableOps).map((opName) => {
                                            const isReadOnly = isReadOnlyOp(opName);
                                            const isRunning = runningKey === `${app.id}:${opName}`;
                                            return (
                                                <button
                                                    key={opName}
                                                    type="button"
                                                    disabled={runningKey !== null}
                                                    onClick={() => {
                                                        if (!isReadOnly) {
                                                            setWriteConfirm({ app, op: opName });
                                                        } else {
                                                            runOp(app.id, opName, false);
                                                        }
                                                    }}
                                                    className={`cursor-pointer rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition disabled:opacity-50 ${
                                                        isReadOnly
                                                            ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                                                            : 'bg-sky-600 text-white hover:bg-sky-500'
                                                    }`}
                                                >
                                                    {isRunning ? '...' : opName}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </section>

                {/* Recent Executions */}
                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Riwayat Eksekusi Terbaru (10 Terakhir)
                        </h2>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {executions.length === 0 ? (
                            <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                                Belum ada eksekusi Ops Git pada server ini.
                            </div>
                        ) : (
                            executions.map((ex) => (
                                <div key={ex.id} className="space-y-2 px-5 py-4 text-xs">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span
                                                className={`inline-flex rounded border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                                                    ex.status === 'ok'
                                                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                                        : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                                }`}
                                            >
                                                {ex.status}
                                            </span>
                                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                                {ex.app_id}
                                            </span>
                                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                                {ex.op}
                                            </span>
                                            {ex.exit_code !== null && (
                                                <span className="font-mono text-[11px] text-slate-500">
                                                    exit {ex.exit_code}
                                                </span>
                                            )}
                                            {ex.duration_ms !== null && (
                                                <span className="font-mono text-[11px] text-slate-500">
                                                    · {ex.duration_ms} ms
                                                </span>
                                            )}
                                        </div>
                                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                            {formatWib(ex.executed_at ?? ex.requested_at)}
                                        </span>
                                    </div>

                                    {ex.stdout_tail && (
                                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11px] text-emerald-300 dark:border-slate-800">
                                            {ex.stdout_tail}
                                        </pre>
                                    )}
                                    {ex.stderr_tail && (
                                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-rose-900/40 bg-slate-950 p-3 font-mono text-[11px] text-rose-300">
                                            {ex.stderr_tail}
                                        </pre>
                                    )}
                                </div>
                            ))
                        )}
                    </div>
                </section>
            </div>

            {writeConfirm && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
                    onClick={() => setWriteConfirm(null)}
                >
                    <div
                        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                            Konfirmasi Operasi `{writeConfirm.op}`
                        </h3>
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                            Aksi{' '}
                            <span className="font-mono font-semibold">
                                {writeConfirm.op === 'pull' ? 'git pull --ff-only' : writeConfirm.op}
                            </span>{' '}
                            untuk <span className="font-mono font-semibold">{writeConfirm.app.id}</span> (
                            {writeConfirm.app.path}) membutuhkan{' '}
                            <span className="font-semibold">approval Telegram owner (15 menit)</span>.
                        </p>
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setWriteConfirm(null)}
                                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                disabled={runningKey !== null}
                                onClick={() => runOp(writeConfirm.app.id, writeConfirm.op, true)}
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
