import { Link } from '@inertiajs/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRelative, type LiveRequest, LiveRequestList } from '../../components/traffic/LiveRequestList';
import { TrafficMapCard } from '../../components/traffic/TrafficMapCard';
import { countryPoint, type TrafficMarker } from '../../components/traffic/world';
import { useCountUp } from '../../hooks/useCountUp';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

interface TrafficOverview {
    requests_in_range: number;
    since_opened: number;
    sampled_requests: number;
    last_received_at: string | null;
    by_continent: { continent: string | null; count: number }[];
    by_country: { country_code: string | null; count: number }[];
    live: LiveRequest[];
}

const POLL_INTERVAL_MS = 12_000;
const RANGES = ['1h', '6h', '24h', '48h'] as const;
type Range = (typeof RANGES)[number];

const RANGE_LABELS: Record<Range, string> = { '1h': '1 jam', '6h': '6 jam', '24h': '24 jam', '48h': '48 jam' };
const CONTINENTS: Record<string, string> = {
    AS: 'Asia',
    EU: 'Eropa',
    NA: 'Amerika Utara',
    SA: 'Amerika Selatan',
    AF: 'Afrika',
    OC: 'Oseania',
};
const CARD = 'rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900';

const countryNames = new Intl.DisplayNames(['id'], { type: 'region' });

function PillTabs<T extends string>({
    label,
    options,
    value,
    onChange,
}: {
    label: string;
    options: readonly { value: T; label: string }[];
    value: T;
    onChange: (value: T) => void;
}) {
    return (
        <div
            role="group"
            aria-label={label}
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-950"
        >
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    onClick={() => onChange(option.value)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        value === option.value
                            ? 'bg-white text-sky-700 shadow-sm dark:bg-slate-800 dark:text-sky-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

function MetricCard({ label, value, hint }: { label: string; value: number; hint: string }) {
    const shown = useCountUp(value);
    return (
        <div className={`${CARD} p-5`}>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
            <div className="mt-1 text-4xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-white">
                {shown.toLocaleString('id-ID')}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>
        </div>
    );
}

function ContinentCard({ name, count, share, top }: { name: string; count: number; share: number; top: boolean }) {
    const shown = useCountUp(count);
    return (
        <div
            className={`rounded-xl border p-4 shadow-sm transition-colors ${
                top
                    ? 'border-sky-500/40 bg-sky-100/70 dark:bg-sky-500/15'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            }`}
        >
            <div
                className={`truncate text-xs font-medium ${top ? 'text-sky-800 dark:text-sky-200' : 'text-slate-500 dark:text-slate-400'}`}
            >
                {name}
            </div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-white">
                {shown.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                {share.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%
            </div>
        </div>
    );
}

export default function ServerTraffic({ server }: { server: ServerItem }) {
    const [range, setRange] = useState<Range>('24h');
    const [view, setView] = useState<'all' | 'attacks'>('all');
    const [paused, setPaused] = useState(false);
    const [data, setData] = useState<TrafficOverview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pulses, setPulses] = useState<Record<string, number>>({});
    const [now, setNow] = useState(() => Date.now());
    const openedAt = useRef(new Date().toISOString());
    const newestId = useRef(0);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        if (paused) return;
        const request = new AbortController();

        const refresh = async () => {
            const query = new URLSearchParams({
                range,
                opened_at: openedAt.current,
                attacks_only: String(view === 'attacks'),
            });
            try {
                const res = await fetch(`/api/servers/${server.id}/traffic?${query}`, {
                    headers: { Accept: 'application/json' },
                    signal: request.signal,
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const next = (await res.json()) as TrafficOverview;

                const arrived = next.live.filter((item) => item.id > newestId.current && item.country_code);
                if (arrived.length > 0) {
                    const pulsedAt = performance.now();
                    setPulses((previous) => ({
                        ...previous,
                        ...Object.fromEntries(arrived.map((item) => [item.country_code, pulsedAt])),
                    }));
                }
                newestId.current = Math.max(newestId.current, ...next.live.map((item) => item.id));
                setData(next);
                setError(null);
            } catch (err) {
                if (request.signal.aborted) return;
                setError(err instanceof Error ? err.message : String(err));
            }
        };

        void refresh();
        const timer = window.setInterval(() => {
            if (!document.hidden) void refresh();
        }, POLL_INTERVAL_MS);
        return () => {
            request.abort();
            window.clearInterval(timer);
        };
    }, [server.id, range, view, paused]);

    const markers = useMemo<TrafficMarker[]>(
        () =>
            (data?.by_country ?? []).flatMap(({ country_code: code, count }) => {
                const point = code ? countryPoint(code) : null;
                if (!code || !point) return [];
                return [
                    {
                        countryCode: code,
                        name: countryNames.of(code) ?? code,
                        count,
                        pulsedAt: pulses[code] ?? null,
                        ...point,
                    },
                ];
            }),
        [data, pulses],
    );

    const sampled = data?.sampled_requests ?? 0;
    const counts = new Map(data?.by_continent.map((row) => [row.continent, row.count]));
    const unknown = sampled - Object.keys(CONTINENTS).reduce((sum, code) => sum + (counts.get(code) ?? 0), 0);
    const busiest = Math.max(0, ...Object.keys(CONTINENTS).map((code) => counts.get(code) ?? 0));
    const isSampled = data !== null && sampled < data.requests_in_range;

    return (
        <AppLayout title={`${server.label} — Traffic`}>
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <Link
                            href={`/servers/${server.id}`}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            ← {server.label}
                        </Link>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                            {data?.last_received_at
                                ? `Data terakhir ${formatRelative(data.last_received_at, now)}, dikirim server tiap 5 menit`
                                : data
                                  ? 'Belum ada data dari collector'
                                  : 'Memuat data…'}
                        </span>
                    </div>
                    <PillTabs
                        label="Rentang waktu"
                        options={RANGES.map((value) => ({ value, label: RANGE_LABELS[value] }))}
                        value={range}
                        onChange={setRange}
                    />
                </div>

                {error && (
                    <div
                        role="alert"
                        className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200"
                    >
                        Data traffic gagal dimuat ({error}). Halaman akan mencoba lagi otomatis.
                    </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <MetricCard
                        label="Request dalam rentang"
                        value={data?.requests_in_range ?? 0}
                        hint={`${RANGE_LABELS[range]} terakhir, semua domain`}
                    />
                    <MetricCard
                        label="Sejak halaman dibuka"
                        value={data?.since_opened ?? 0}
                        hint="Bertambah setiap collector mengirim data"
                    />
                </div>

                <TrafficMapCard markers={markers} />

                <section aria-label="Request per benua" className="space-y-2">
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                        {Object.entries(CONTINENTS).map(([code, name]) => {
                            const count = counts.get(code) ?? 0;
                            return (
                                <ContinentCard
                                    key={code}
                                    name={name}
                                    count={count}
                                    share={sampled > 0 ? (count / sampled) * 100 : 0}
                                    top={count > 0 && count === busiest}
                                />
                            );
                        })}
                    </div>
                    {(isSampled || unknown > 0) && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            {isSampled &&
                                `Peta dan angka benua memakai ${sampled.toLocaleString('id-ID')} request yang tercatat rinci. `}
                            {unknown > 0 && `${unknown.toLocaleString('id-ID')} request tidak diketahui asalnya. `}
                            {unknown > 0 &&
                                unknown === sampled &&
                                'Pastikan database GeoLite2 sudah terpasang di server JagaServer.'}
                        </p>
                    )}
                </section>

                <section aria-label="Request terbaru" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Request terbaru</h2>
                        <div className="flex items-center gap-2">
                            <PillTabs
                                label="Jenis request"
                                options={[
                                    { value: 'all', label: 'All' },
                                    { value: 'attacks', label: 'Attacks' },
                                ]}
                                value={view}
                                onChange={setView}
                            />
                            <button
                                type="button"
                                aria-pressed={paused}
                                onClick={() => setPaused(!paused)}
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                                    paused
                                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                                }`}
                            >
                                <svg viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor" aria-hidden>
                                    {paused ? <path d="M2.5 1v10l8-5z" /> : <path d="M2 1h3v10H2zM7 1h3v10H7z" />}
                                </svg>
                                {paused ? 'Lanjutkan' : 'Jeda'}
                            </button>
                        </div>
                    </div>
                    {data && data.live.length > 0 ? (
                        <LiveRequestList requests={data.live} now={now} />
                    ) : (
                        <div className={`${CARD} px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400`}>
                            {!data
                                ? 'Memuat request…'
                                : view === 'attacks'
                                  ? 'Tidak ada request mencurigakan dalam rentang ini.'
                                  : 'Belum ada request rinci dalam rentang ini.'}
                        </div>
                    )}
                </section>
            </div>
        </AppLayout>
    );
}
