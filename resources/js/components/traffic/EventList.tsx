import type { ReactNode } from 'react';
import { countryCodeToFlag } from '../IpGeoBadge';
import { countryName, formatNetwork, type Verdict } from './events';
import { formatRelative } from './LiveRequestList';
import { VerdictBadge } from './VerdictBadge';

export interface EventGroup {
    ip: string;
    path: string;
    verdict: Verdict;
    domain: string;
    method: string;
    status: number;
    country_code: string | null;
    asn_number: number | null;
    asn_org: string | null;
    count: number;
    last_seen: string;
}

export function eventKey(event: Pick<EventGroup, 'ip' | 'path' | 'verdict'>): string {
    return JSON.stringify([event.ip, event.path, event.verdict]);
}

interface EventListProps<T extends EventGroup> {
    events: T[];
    now: number;
    note?: (event: T) => ReactNode;
    action?: (event: T) => ReactNode;
}

export function EventList<T extends EventGroup>({ events, now, note, action }: EventListProps<T>) {
    return (
        <ul className="grid grid-cols-1 divide-y divide-slate-200 dark:divide-slate-800">
            {events.map((event) => (
                <li key={eventKey(event)} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                    <span
                        className="w-12 shrink-0 text-right text-sm font-semibold text-slate-900 tabular-nums dark:text-white"
                        title={`${event.count.toLocaleString('id-ID')} request`}
                    >
                        {event.count.toLocaleString('id-ID')}×
                    </span>
                    <span
                        className="shrink-0 text-base leading-none"
                        title={event.country_code ? countryName(event.country_code) : 'Tidak diketahui'}
                    >
                        {countryCodeToFlag(event.country_code ?? '')}
                    </span>
                    <div className="min-w-48 flex-1">
                        <div className="truncate font-mono text-xs text-slate-900 dark:text-white" title={event.path}>
                            <span className="text-slate-500 dark:text-slate-400">{event.method}</span> {event.path}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {event.domain} · <span className="font-mono">{event.ip}</span> ·{' '}
                            {formatNetwork(event.asn_number, event.asn_org)}
                        </div>
                        {note && (
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{note(event)}</div>
                        )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {event.status}
                    </span>
                    <VerdictBadge verdict={event.verdict} />
                    <time
                        dateTime={event.last_seen}
                        className="w-20 shrink-0 text-right text-[11px] text-slate-500 tabular-nums dark:text-slate-400"
                    >
                        {formatRelative(event.last_seen, now)}
                    </time>
                    {action?.(event)}
                </li>
            ))}
        </ul>
    );
}
