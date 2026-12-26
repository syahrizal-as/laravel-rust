import { Link } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { countryCodeToFlag } from '../IpGeoBadge';
import { PillTabs } from '../PillTabs';
import { CARD, countryName, type EventFilters, eventsQuery, type Range, RANGE_LABELS } from './events';

type RankBy = 'ip' | 'network' | 'country' | 'site' | 'page' | 'rule';

interface RankedItem {
    key: string | null;
    label: string | null;
    count: number;
    percentage: number;
}

interface Ranking {
    total: number;
    items: RankedItem[];
}

const COLLAPSED_ROWS = 8;

const TABS: readonly { value: RankBy; label: string }[] = [
    { value: 'ip', label: 'IP' },
    { value: 'network', label: 'Network' },
    { value: 'country', label: 'Country' },
    { value: 'site', label: 'Sites' },
    { value: 'page', label: 'Page' },
    { value: 'rule', label: 'Rule' },
];

const BARS: Record<RankBy, string> = {
    ip: 'from-sky-500/60 to-sky-600 dark:to-sky-400',
    network: 'from-violet-500/60 to-violet-600 dark:to-violet-400',
    country: 'from-emerald-500/60 to-emerald-600 dark:to-emerald-400',
    site: 'from-orange-500/60 to-orange-600 dark:to-orange-400',
    page: 'from-pink-500/60 to-pink-600 dark:to-pink-400',
    rule: 'from-indigo-500/60 to-indigo-600 dark:to-indigo-400',
};

const RULES: Record<string, { label: string; hint: string; filters: EventFilters }> = {
    harmful_content: {
        label: 'Harmful content',
        hint: 'Path mengarah ke file atau alat sensitif, misalnya /.git atau /.env',
        filters: { preset: 'harmful_content' },
    },
    login_attempts: {
        label: 'Login attempts',
        hint: 'POST ke halaman login',
        filters: { preset: 'login_attempts' },
    },
    refused_by_status: {
        label: 'Ditolak aplikasi',
        hint: 'Aplikasi menjawab dengan status penolakan, misalnya 403 atau 429',
        filters: { verdict: 'checked' },
    },
};

function describe(by: RankBy, item: RankedItem): { label: string; hint?: string; filters: EventFilters | null } {
    const { key } = item;
    if (key === null) return { label: 'Tidak diketahui', filters: null };
    switch (by) {
        case 'ip':
            return { label: key, filters: { ip: key } };
        case 'network':
            return { label: `AS${key} ${item.label === key ? '' : (item.label ?? '')}`, filters: { asn: key } };
        case 'country':
            return { label: `${countryCodeToFlag(key)} ${countryName(key)}`, filters: { country: key } };
        case 'site':
            return { label: key, filters: { domain: key } };
        case 'page':
            return { label: key, filters: { path: key } };
        case 'rule':
            return RULES[key] ?? { label: key, filters: null };
    }
}

interface TopAttacksProps {
    serverId: number;
    range: Range;
    /** Changes when new data arrived, so the ranking is loaded again. */
    revision: string | null;
}

export function TopAttacks({ serverId, range, revision }: TopAttacksProps) {
    const [by, setBy] = useState<RankBy>('ip');
    const [loaded, setLoaded] = useState<{ by: RankBy; ranking: Ranking } | null>(null);
    const [expanded, setExpanded] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const request = new AbortController();
        fetch(`/api/servers/${serverId}/attacks-summary?range=${range}&by=${by}`, {
            headers: { Accept: 'application/json' },
            signal: request.signal,
        })
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                setLoaded({ by, ranking: (await res.json()) as Ranking });
                setFailed(false);
            })
            .catch(() => {
                if (!request.signal.aborted) setFailed(true);
            });
        return () => request.abort();
    }, [serverId, range, by, revision]);

    const ranking = loaded?.by === by ? loaded.ranking : null;
    const largest = ranking?.items[0]?.count ?? 1;

    return (
        <section aria-label="Sumber serangan teratas" className={`${CARD} p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Top</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        {ranking
                            ? `${ranking.total.toLocaleString('id-ID')} request mencurigakan, ${RANGE_LABELS[range]} terakhir`
                            : 'Memuat data…'}
                    </p>
                </div>
                <PillTabs label="Kelompokkan menurut" options={TABS} value={by} onChange={setBy} />
            </div>

            {failed && (
                <p role="alert" className="mt-4 text-sm text-rose-700 dark:text-rose-300">
                    Peringkat gagal dimuat.
                </p>
            )}
            {ranking && ranking.items.length === 0 && (
                <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Tidak ada request mencurigakan dalam rentang ini.
                </p>
            )}

            <ol className="mt-4 grid grid-cols-1 gap-1">
                {ranking?.items.slice(0, expanded ? undefined : COLLAPSED_ROWS).map((item) => {
                    const { label, hint, filters } = describe(by, item);
                    const row = (
                        <>
                            <div className="flex items-baseline justify-between gap-4 text-xs">
                                <span className="truncate font-mono text-slate-900 dark:text-white">{label}</span>
                                <span className="shrink-0 text-slate-500 tabular-nums dark:text-slate-400">
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                        {item.count.toLocaleString('id-ID')}
                                    </span>{' '}
                                    · {item.percentage.toLocaleString('id-ID')}%
                                </span>
                            </div>
                            <div className="mt-1.5 h-2 rounded-r bg-slate-100 dark:bg-slate-800">
                                <div
                                    className={`h-full min-w-1 rounded-r bg-gradient-to-r transition-[width] duration-500 ${BARS[by]}`}
                                    style={{ width: `${(item.count / largest) * 100}%` }}
                                />
                            </div>
                            <div
                                role="tooltip"
                                className="pointer-events-none absolute top-full left-2 z-10 hidden max-w-sm rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-lg group-hover:block group-focus-visible:block dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                                <div className="font-mono font-medium break-all text-slate-900 dark:text-white">
                                    {label}
                                </div>
                                {hint && <div className="mt-0.5">{hint}</div>}
                                <div className="mt-0.5">
                                    {item.count.toLocaleString('id-ID')} dari {ranking.total.toLocaleString('id-ID')}{' '}
                                    request mencurigakan
                                </div>
                                {filters && <div className="mt-0.5">Klik untuk melihat semua eventnya</div>}
                            </div>
                        </>
                    );
                    const className = 'group relative block rounded-lg px-2 py-2';
                    return (
                        <li key={item.key ?? 'unknown'}>
                            {filters ? (
                                <Link
                                    href={`/servers/${serverId}/events?${eventsQuery(range, filters)}`}
                                    className={`${className} transition hover:bg-slate-50 dark:hover:bg-slate-800/60`}
                                >
                                    {row}
                                </Link>
                            ) : (
                                <div className={className}>{row}</div>
                            )}
                        </li>
                    );
                })}
            </ol>
            {ranking && ranking.items.length > COLLAPSED_ROWS && (
                <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                    className="mt-2 px-2 text-xs font-medium text-sky-700 hover:underline dark:text-sky-300"
                >
                    {expanded ? 'Ringkas' : `Tampilkan ${ranking.items.length} teratas`}
                </button>
            )}
        </section>
    );
}
