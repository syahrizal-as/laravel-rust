import { Link } from '@inertiajs/react';
import { useState } from 'react';
import TablePagination, { usePagination } from '../../components/TablePagination';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

interface DomainSummaryRow {
    id: number;
    domain: string;
    source: string;
    window_start: string;
    window_seconds: number;
    requests: number;
    status_2xx: number;
    status_3xx: number;
    status_4xx: number;
    status_5xx: number;
    login_paths: Array<{ path: string; total: number; ok: number; failed: number }>;
    top_paths?: Array<{ path: string; count: number; status_4xx: number; status_5xx: number }>;
    top_errors: Array<{ message: string; count: number }>;
    parse_errors: number;
    collected_at: string;
}

interface DomainEventRow {
    id: number;
    kind: string;
    occurred_at: string;
    received_at: string;
    user_ref: string | null;
    ip: string | null;
    path: string | null;
    message: string | null;
    severity: string | null;
}

interface DomainShowProps {
    server: ServerItem;
    domain: string;
    summaries: DomainSummaryRow[];
    events?: DomainEventRow[];
}

function formatWib(raw: string | null | undefined): string {
    if (!raw) return '-';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })} WIB`;
}

export default function DomainShow({ server, domain, summaries, events = [] }: DomainShowProps) {
    const [selectedErrorRow, setSelectedErrorRow] = useState<DomainSummaryRow | null>(null);
    const visibleSummaries = summaries.filter(
        (row) => !(row.source === 'nginx' && row.requests === 0 && row.status_4xx === 0 && row.status_5xx === 0),
    );
    const pagination = usePagination(visibleSummaries, 15);
    const eventsPagination = usePagination(events, 15);
    const latest = visibleSummaries[0] ?? summaries[0];

    return (
        <AppLayout title={`Domain: ${domain} — ${server.label}`}>
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <Link
                            href={`/servers/${server.id}`}
                            className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                        >
                            ← Kembali ke {server.label}
                        </Link>
                        <h2 className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white">
                            {domain}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            Ringkasan log web 24 jam terakhir ({summaries.length} window)
                        </p>
                    </div>
                </div>

                {latest && (
                    <div className="grid gap-4 sm:grid-cols-4">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/70">
                            <div className="text-xs text-slate-500">Requests (terbaru)</div>
                            <div className="mt-1 font-mono text-xl font-semibold">{latest.requests}</div>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/70">
                            <div className="text-xs text-slate-500">4xx</div>
                            <div className="mt-1 font-mono text-xl font-semibold text-amber-600 dark:text-amber-300">
                                {latest.status_4xx}
                            </div>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/70">
                            <div className="text-xs text-slate-500">5xx</div>
                            <div className="mt-1 font-mono text-xl font-semibold text-rose-600 dark:text-rose-400">
                                {latest.status_5xx}
                            </div>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/70">
                            <div className="text-xs text-slate-500">Parse Errors</div>
                            <div className="mt-1 font-mono text-xl font-semibold">{latest.parse_errors}</div>
                        </div>
                    </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">Keterangan Status HTTP:</div>
                    <div className="mt-1.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                            <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-300">2xx</span>{' '}
                            — Sukses (<span className="font-mono">200 OK</span>, halaman/API berhasil dimuat)
                        </div>
                        <div>
                            <span className="font-mono font-semibold text-sky-600 dark:text-sky-300">3xx</span> —
                            Redirect (<span className="font-mono">301/302/304</span>, pengalihan halaman/cache)
                        </div>
                        <div>
                            <span className="font-mono font-semibold text-amber-600 dark:text-amber-300">4xx</span> —
                            Error Klien (<span className="font-mono">404</span> tidak ditemukan,{' '}
                            <span className="font-mono">401/403</span> ditolak, <span className="font-mono">422</span>)
                        </div>
                        <div>
                            <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">5xx</span> —
                            Error Server (<span className="font-mono">500</span> app crash,{' '}
                            <span className="font-mono">502/504</span> upstream mati/timeout)
                        </div>
                    </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-slate-200 uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-4 py-3">Window Start (WIB)</th>
                                    <th className="px-4 py-3">Source</th>
                                    <th className="px-4 py-3">Requests</th>
                                    <th className="px-4 py-3">2xx / 3xx</th>
                                    <th className="px-4 py-3">4xx</th>
                                    <th className="px-4 py-3">5xx</th>
                                    <th className="px-4 py-3">Login Paths</th>
                                    <th className="px-4 py-3">Top Paths</th>
                                    <th className="px-4 py-3">Top Errors</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {pagination.paginatedItems.length === 0 ? (
                                    <tr>
                                        <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                                            Belum ada data 24 jam terakhir untuk domain ini.
                                        </td>
                                    </tr>
                                ) : (
                                    pagination.paginatedItems.map((row) => (
                                        <tr key={row.id}>
                                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-500">
                                                {formatWib(row.window_start)}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono">{row.source}</td>
                                            <td className="px-4 py-2.5 font-mono font-semibold">{row.requests}</td>
                                            <td className="px-4 py-2.5 font-mono">
                                                {row.status_2xx} / {row.status_3xx}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-amber-600 dark:text-amber-300">
                                                {row.status_4xx}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-rose-600 dark:text-rose-400">
                                                {row.status_5xx}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono">
                                                {(row.login_paths ?? []).length === 0
                                                    ? '-'
                                                    : row.login_paths
                                                          .map((lp) => `${lp.path} (${lp.ok}ok/${lp.failed}fail)`)
                                                          .join(', ')}
                                            </td>
                                            <td className="max-w-xs truncate px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                                                {(row.top_paths ?? []).length === 0
                                                    ? '-'
                                                    : (row.top_paths ?? [])
                                                          .map((tp) => `${tp.path} (${tp.count}x)`)
                                                          .join(', ')}
                                            </td>
                                            <td className="max-w-xs px-4 py-2.5 font-mono text-rose-600 dark:text-rose-300">
                                                {(row.top_errors ?? []).length === 0 ? (
                                                    '-'
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedErrorRow(row)}
                                                        className="flex max-w-xs items-center gap-1.5 text-left hover:underline"
                                                        title="Klik untuk lihat detail error lengkap"
                                                    >
                                                        <span className="truncate">
                                                            {row.top_errors
                                                                .map((e) => `[${e.count}x] ${e.message}`)
                                                                .join('; ')}
                                                        </span>
                                                        <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                                            Detail
                                                        </span>
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={visibleSummaries.length}
                        page={pagination.page}
                        pageSize={pagination.pageSize}
                        onPageChange={pagination.setPage}
                        onPageSizeChange={pagination.setPageSize}
                    />
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
                    <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Application Events (Login &amp; Exception — Fase 2)
                        </h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="border-b border-slate-200 uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-4 py-3">Waktu (WIB)</th>
                                    <th className="px-4 py-3">Kind</th>
                                    <th className="px-4 py-3">User Ref</th>
                                    <th className="px-4 py-3">IP</th>
                                    <th className="px-4 py-3">Path</th>
                                    <th className="px-4 py-3">Message</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {eventsPagination.paginatedItems.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                                            Belum ada event aplikasi (HMAC ingest) untuk domain ini.
                                        </td>
                                    </tr>
                                ) : (
                                    eventsPagination.paginatedItems.map((ev) => (
                                        <tr key={ev.id}>
                                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-500">
                                                {formatWib(ev.occurred_at)}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono font-semibold">{ev.kind}</td>
                                            <td className="px-4 py-2.5 font-mono">{ev.user_ref ?? '-'}</td>
                                            <td className="px-4 py-2.5 font-mono">{ev.ip ?? '-'}</td>
                                            <td className="px-4 py-2.5 font-mono">{ev.path ?? '-'}</td>
                                            <td className="max-w-sm truncate px-4 py-2.5 font-mono text-rose-600 dark:text-rose-300">
                                                {ev.message ?? '-'}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={events.length}
                        page={eventsPagination.page}
                        pageSize={eventsPagination.pageSize}
                        onPageChange={eventsPagination.setPage}
                        onPageSizeChange={eventsPagination.setPageSize}
                    />
                </div>
            </div>

            {selectedErrorRow && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="error-detail-title"
                    onClick={() => setSelectedErrorRow(null)}
                >
                    <div
                        className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                            <div>
                                <h3
                                    id="error-detail-title"
                                    className="text-base font-semibold text-slate-900 dark:text-white"
                                >
                                    Detail Top Errors — {domain}
                                </h3>
                                <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                                    Window: {formatWib(selectedErrorRow.window_start)} · Source:{' '}
                                    {selectedErrorRow.source} · Requests: {selectedErrorRow.requests} (4xx:{' '}
                                    {selectedErrorRow.status_4xx}, 5xx: {selectedErrorRow.status_5xx})
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedErrorRow(null)}
                                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                                Tutup
                            </button>
                        </div>

                        <div className="mt-4 max-h-96 space-y-3 overflow-y-auto">
                            {selectedErrorRow.top_errors.map((err, idx) => (
                                <div
                                    key={idx}
                                    className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5 dark:bg-rose-950/20"
                                >
                                    <div className="mb-1 flex items-center justify-between">
                                        <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                            {err.count}x occurrences
                                        </span>
                                    </div>
                                    <pre className="whitespace-pre-wrap break-words font-mono text-xs text-slate-800 dark:text-slate-200">
                                        {err.message}
                                    </pre>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </AppLayout>
    );
}
