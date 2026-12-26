import { countryCodeToFlag } from '../IpGeoBadge';
import { formatNetwork, type Verdict } from './events';
import { VerdictBadge } from './VerdictBadge';

export interface LiveRequest {
    id: number;
    domain: string;
    masked_ip: string;
    country_code: string | null;
    asn_number: number | null;
    asn_org: string | null;
    method: string;
    path: string;
    status: number;
    verdict: Verdict;
    occurred_at: string;
}

const NEUTRAL = {
    dot: 'bg-slate-400',
    badge: 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

function statusStyle(status: number) {
    if (status >= 500) {
        return { dot: 'bg-rose-500', badge: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300' };
    }
    if (status >= 400) {
        return { dot: 'bg-amber-500', badge: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300' };
    }
    if (status >= 200 && status < 300) {
        return {
            dot: 'bg-emerald-500',
            badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        };
    }
    return NEUTRAL;
}

export function formatRelative(iso: string, now: number): string {
    const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
    if (seconds < 60) return `${seconds} dtk lalu`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)} mnt lalu`;
    return `${Math.floor(seconds / 3600)} jam lalu`;
}

export function formatFreshness(data: { last_received_at: string | null } | null, now: number): string {
    if (!data) return 'Memuat data…';
    return data.last_received_at
        ? `Data terakhir ${formatRelative(data.last_received_at, now)}, dikirim server tiap 5 menit`
        : 'Belum ada data dari collector';
}

interface LiveRequestListProps {
    requests: LiveRequest[];
    now: number;
    /** Adds the network of the visitor and the verdict to each row. */
    detailed?: boolean;
}

export function LiveRequestList({ requests, now, detailed = false }: LiveRequestListProps) {
    return (
        <ul className="grid grid-cols-1 gap-2">
            {requests.map((request) => {
                const style = statusStyle(request.status);
                return (
                    <li
                        key={request.id}
                        className="flex animate-row-in items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm motion-reduce:animate-none dark:border-slate-800 dark:bg-slate-900"
                    >
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} aria-hidden />
                        <span
                            className="shrink-0 text-base leading-none"
                            title={request.country_code ?? 'Tidak diketahui'}
                        >
                            {countryCodeToFlag(request.country_code ?? '')}
                        </span>
                        <div className="min-w-0 flex-1">
                            <div
                                className="truncate font-mono text-xs text-slate-900 dark:text-white"
                                title={request.path}
                            >
                                <span className="text-slate-500 dark:text-slate-400">{request.method}</span>{' '}
                                {request.path}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {request.domain} · <span className="font-mono">{request.masked_ip}</span>
                                {detailed && (
                                    <span className="xl:hidden">
                                        {' '}
                                        · {formatNetwork(request.asn_number, request.asn_org)}
                                    </span>
                                )}
                            </div>
                        </div>
                        {detailed && (
                            <>
                                <span
                                    className="hidden w-52 shrink-0 truncate text-[11px] text-slate-500 xl:block dark:text-slate-400"
                                    title={formatNetwork(request.asn_number, request.asn_org)}
                                >
                                    {formatNetwork(request.asn_number, request.asn_org)}
                                </span>
                                <VerdictBadge verdict={request.verdict} />
                            </>
                        )}
                        <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${style.badge}`}
                        >
                            {request.status}
                        </span>
                        <time
                            dateTime={request.occurred_at}
                            className="w-20 shrink-0 text-right text-[11px] text-slate-500 tabular-nums dark:text-slate-400"
                        >
                            {formatRelative(request.occurred_at, now)}
                        </time>
                    </li>
                );
            })}
        </ul>
    );
}
