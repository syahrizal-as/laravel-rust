import { useEffect, useState } from 'react';

export type TransferFileCounts = Partial<Record<'pending' | 'sent' | 'failed' | 'skipped', number>>;

interface TransferFileItem {
    id: number;
    relative_path: string;
    size: number;
    modtime: string;
    status: string;
    error: string | null;
    sent_at: string | null;
}

const FILE_STATUS: Record<string, { label: string; style: string }> = {
    pending: { label: 'Menunggu', style: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300' },
    sent: { label: 'Sukses', style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
    failed: { label: 'Gagal', style: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300' },
    skipped: {
        label: 'Dilewati',
        style: 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    },
};

const ORDER = ['sent', 'failed', 'pending', 'skipped'] as const;

export function formatBytes(size: number): string {
    if (size < 0) return '-';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = size;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${unit === 0 ? value : Number(value.toFixed(1))} ${units[unit]}`;
}

function formatWib(raw: string | null): string {
    if (!raw) return '-';
    return `${new Date(raw).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'medium',
    })} WIB`;
}

function FileStatusBadge({ status }: { status: string }) {
    const known = FILE_STATUS[status];
    return (
        <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${known?.style ?? FILE_STATUS.skipped.style}`}
        >
            {known?.label ?? status}
        </span>
    );
}

export function TransferFileSummary({ counts }: { counts: TransferFileCounts | undefined }) {
    const total = ORDER.reduce((sum, key) => sum + (counts?.[key] ?? 0), 0);
    if (total === 0) return null;
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="text-slate-500 dark:text-slate-400">{total} file:</span>
            {ORDER.filter((key) => (counts?.[key] ?? 0) > 0).map((key) => (
                <span
                    key={key}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${FILE_STATUS[key].style}`}
                >
                    {FILE_STATUS[key].label} {counts?.[key]}
                </span>
            ))}
        </span>
    );
}

/** Loads a run's per-file log when its row is opened; `version` changes refetch it while the run moves. */
export function TransferRunFiles({ url, open, version }: { url: string; open: boolean; version: string }) {
    const [files, setFiles] = useState<TransferFileItem[] | null>(null);
    const [total, setTotal] = useState(0);
    const [limit, setLimit] = useState(0);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        fetch(url, { headers: { Accept: 'application/json' } })
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return (await res.json()) as { files: TransferFileItem[]; total: number; limit: number };
            })
            .then((body) => {
                if (cancelled) return;
                setFiles(body.files);
                setTotal(body.total);
                setLimit(body.limit);
                setError(null);
            })
            .catch((err: unknown) => {
                if (!cancelled) setError(err instanceof Error ? err.message : String(err));
            });
        return () => {
            cancelled = true;
        };
    }, [url, open, version]);

    if (!open) return null;
    if (error)
        return <p className="mt-2 text-[11px] text-rose-600 dark:text-rose-400">Gagal memuat daftar file: {error}</p>;
    if (files === null)
        return <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Memuat daftar file…</p>;
    if (files.length === 0) {
        return (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                Tidak ada log per file untuk run ini (tidak ada file yang cocok, atau run dibuat sebelum fitur ini ada).
            </p>
        );
    }

    return (
        <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50 text-slate-500 uppercase dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                        <th className="px-3 py-2">Path</th>
                        <th className="px-3 py-2 text-right">Ukuran</th>
                        <th className="px-3 py-2" title="Tanggal terakhir file diubah, bukan tanggal dibuat">
                            Diubah (modtime)
                        </th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Terkirim</th>
                        <th className="px-3 py-2">Error</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {files.map((file) => (
                        <tr key={file.id} className="text-slate-700 dark:text-slate-200">
                            <td className="px-3 py-1.5 font-mono break-all">{file.relative_path}</td>
                            <td className="px-3 py-1.5 text-right whitespace-nowrap">{formatBytes(file.size)}</td>
                            <td className="px-3 py-1.5 whitespace-nowrap">{formatWib(file.modtime)}</td>
                            <td className="px-3 py-1.5">
                                <FileStatusBadge status={file.status} />
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">{formatWib(file.sent_at)}</td>
                            <td className="px-3 py-1.5 break-words text-rose-600 dark:text-rose-400">
                                {file.error ?? ''}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {total > files.length && (
                <p className="border-t border-slate-200 px-3 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Menampilkan {files.length} dari {total} file (maksimal {limit}; yang gagal dan menunggu ditampilkan
                    dulu).
                </p>
            )}
        </div>
    );
}
