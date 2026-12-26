import { useEffect, useMemo, useRef, useState } from 'react';
import { PillTabs } from '../../components/PillTabs';
import { CARD, countryName, type Range, RANGE_LABELS } from '../../components/traffic/events';
import { formatFreshness, LiveRequestList } from '../../components/traffic/LiveRequestList';
import { PauseButton } from '../../components/traffic/PauseButton';
import { TrafficHeader } from '../../components/traffic/TrafficHeader';
import { TrafficMapCard } from '../../components/traffic/TrafficMapCard';
import { countryPoint, type TrafficMarker } from '../../components/traffic/world';
import { useCountUp } from '../../hooks/useCountUp';
import { useNow, useTraffic } from '../../hooks/useTraffic';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

const CONTINENTS: Record<string, string> = {
    AS: 'Asia',
    EU: 'Eropa',
    NA: 'Amerika Utara',
    SA: 'Amerika Selatan',
    AF: 'Afrika',
    OC: 'Oseania',
};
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
    const { data, error } = useTraffic(server.id, range, view === 'attacks', paused);
    const [pulses, setPulses] = useState<Record<string, number>>({});
    const now = useNow();
    const newestId = useRef(0);

    useEffect(() => {
        if (!data) return;
        const arrived = data.live.filter((item) => item.id > newestId.current && item.country_code);
        if (arrived.length > 0) {
            const pulsedAt = performance.now();
            setPulses((previous) => ({
                ...previous,
                ...Object.fromEntries(arrived.map((item) => [item.country_code, pulsedAt])),
            }));
        }
        newestId.current = Math.max(newestId.current, ...data.live.map((item) => item.id));
    }, [data]);

    const markers = useMemo<TrafficMarker[]>(
        () =>
            (data?.by_country ?? []).flatMap(({ country_code: code, count }) => {
                const point = code ? countryPoint(code) : null;
                if (!code || !point) return [];
                return [
                    {
                        countryCode: code,
                        name: countryName(code),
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
                <TrafficHeader
                    server={server}
                    current="traffic"
                    note={formatFreshness(data, now)}
                    range={range}
                    onRangeChange={setRange}
                />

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
                            <PauseButton paused={paused} onToggle={() => setPaused(!paused)} />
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
