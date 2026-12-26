export const RANGES = ['1h', '6h', '24h', '48h'] as const;
export type Range = (typeof RANGES)[number];

export const RANGE_LABELS: Record<Range, string> = { '1h': '1 jam', '6h': '6 jam', '24h': '24 jam', '48h': '48 jam' };
export const RANGE_OPTIONS = RANGES.map((value) => ({ value, label: RANGE_LABELS[value] }));

export const CARD = 'rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900';
export const BUTTON =
    'rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700';

export type Verdict = 'logged' | 'checked' | 'blocked';
export type Preset = 'harmful_content' | 'login_attempts' | 'logged_only';

/** Filters of the events page, named as the API expects them in `filter[…]`. */
export interface EventFilters {
    path?: string | null;
    ip?: string | null;
    domain?: string | null;
    asn?: number | string | null;
    country?: string | null;
    verdict?: string | null;
    preset?: Preset | null;
}

export function eventsQuery(range: Range, filters: EventFilters, page = 1): string {
    const query = new URLSearchParams({ range });
    for (const [field, value] of Object.entries(filters)) {
        if (value !== null && value !== undefined && value !== '') query.set(`filter[${field}]`, String(value));
    }
    if (page > 1) query.set('page', String(page));
    return query.toString();
}

const countryNames = new Intl.DisplayNames(['id'], { type: 'region' });

export function countryName(code: string): string {
    try {
        return countryNames.of(code.toUpperCase()) ?? code;
    } catch {
        return code;
    }
}

export function formatNetwork(number: number | null, organization: string | null): string {
    return number === null ? 'ASN tidak diketahui' : [`AS${number}`, organization].filter(Boolean).join(' ');
}
