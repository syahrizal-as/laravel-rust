import { Link } from '@inertiajs/react';
import type { ServerItem } from '../../types';
import { PillTabs } from '../PillTabs';
import { BUTTON, type Range, RANGE_OPTIONS } from './events';

interface TrafficHeaderProps {
    server: ServerItem;
    current: 'traffic' | 'attacks' | 'events';
    note?: string;
    range: Range;
    onRangeChange: (range: Range) => void;
}

const PAGES = [
    { value: 'traffic', label: 'Traffic' },
    { value: 'attacks', label: 'Attacks' },
    { value: 'events', label: 'Events' },
] as const;

export function TrafficHeader({ server, current, note, range, onRangeChange }: TrafficHeaderProps) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
                <Link href={`/servers/${server.id}`} className={BUTTON}>
                    ← {server.label}
                </Link>
                <nav aria-label="Halaman monitor" className="flex gap-4 text-xs font-medium">
                    {PAGES.map((page) => (
                        <Link
                            key={page.value}
                            href={`/servers/${server.id}/${page.value}`}
                            aria-current={page.value === current ? 'page' : undefined}
                            className={`border-b-2 py-1.5 transition ${
                                page.value === current
                                    ? 'border-sky-500 text-sky-700 dark:text-sky-300'
                                    : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                            }`}
                        >
                            {page.label}
                        </Link>
                    ))}
                </nav>
                {note && <span className="text-xs text-slate-500 dark:text-slate-400">{note}</span>}
            </div>
            <PillTabs label="Rentang waktu" options={RANGE_OPTIONS} value={range} onChange={onRangeChange} />
        </div>
    );
}
