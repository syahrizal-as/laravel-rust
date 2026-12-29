import { useEffect, useRef, useState } from 'react';

interface DateRangePickerProps {
    from: string;
    to: string;
    disabled?: boolean;
    onChange: (from: string, to: string) => void;
}

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const NAV_BUTTON =
    'rounded-md px-2 py-1 text-sm text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800';
const MONTH_SELECT =
    'rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white';
const MONTHS = Array.from({ length: 12 }, (_, i) =>
    new Date(2000, i, 1).toLocaleDateString('id-ID', { month: 'long' }),
);
// How far back the year list reaches; a year already chosen further back is still listed.
const YEARS_BACK = 20;

function toIso(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

function fromIso(iso: string): Date {
    return new Date(`${iso}T00:00:00`);
}

function formatDay(iso: string): string {
    return fromIso(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatRange(from: string, to: string): string {
    if (from && to) return from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;
    if (to) return `Sampai ${formatDay(to)}`;
    return `Sejak ${formatDay(from)}`;
}

function monthDays(month: Date): Date[] {
    const leading = (month.getDay() + 6) % 7;
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cells = Math.ceil((leading + daysInMonth) / 7) * 7;
    return Array.from({ length: cells }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i - leading + 1));
}

function presets(): { label: string; from: string; to: string }[] {
    const now = new Date();
    const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
    return [
        {
            label: 'Bulan lalu',
            from: toIso(new Date(year, month - 1, 1)),
            to: toIso(new Date(year, month, 0)),
        },
        { label: 'Tahun lalu', from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
        { label: 'Lebih lama dari 30 hari', from: '', to: toIso(new Date(year, month, day - 30)) },
        { label: 'Lebih lama dari 90 hari', from: '', to: toIso(new Date(year, month, day - 90)) },
        { label: 'Lebih lama dari 1 tahun', from: '', to: toIso(new Date(year - 1, month, day)) },
    ];
}

export function DateRangePicker({ from, to, disabled = false, onChange }: DateRangePickerProps) {
    const [open, setOpen] = useState(false);
    const [month, setMonth] = useState(new Date());
    // The first click only marks a start; the filter changes once both ends are known.
    const [pendingStart, setPendingStart] = useState<string | null>(null);
    const [hovered, setHovered] = useState<string | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const closeOutside = (e: PointerEvent) => {
            if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
        };
        const closeOnEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        document.addEventListener('pointerdown', closeOutside);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('pointerdown', closeOutside);
            document.removeEventListener('keydown', closeOnEscape);
        };
    }, [open]);

    const toggle = () => {
        const shown = fromIso(to || from || toIso(new Date()));
        setMonth(new Date(shown.getFullYear(), shown.getMonth(), 1));
        setPendingStart(null);
        setHovered(null);
        setOpen(!open);
    };

    const apply = (start: string, end: string) => {
        onChange(start, end);
        setPendingStart(null);
        setOpen(false);
    };

    const pick = (day: string) => {
        if (!pendingStart) setPendingStart(day);
        else if (day < pendingStart) apply(day, pendingStart);
        else apply(pendingStart, day);
    };

    const moveMonth = (offset: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1));
    const showMonth = (year: number, monthIndex: number) => {
        const now = new Date();
        // Days after today cannot be picked, so a month past the current one would be empty.
        const latest = year > now.getFullYear() || (year === now.getFullYear() && monthIndex > now.getMonth());
        setMonth(latest ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(year, monthIndex, 1));
    };
    const pickWholeMonth = () => {
        const first = toIso(month);
        const last = toIso(new Date(month.getFullYear(), month.getMonth() + 1, 0));
        apply(first, last < toIso(new Date()) ? last : toIso(new Date()));
    };

    const ends = pendingStart ? [pendingStart, hovered ?? pendingStart].sort() : [from, to];
    const [start, end] = ends;
    const isEdge = (day: string) => day === start || day === end;
    const isInside = (day: string) => Boolean(start || end) && (!start || day >= start) && (!end || day <= end);
    const today = toIso(new Date());
    const hasValue = Boolean(from || to);
    const thisYear = new Date().getFullYear();
    const thisMonth = new Date().getMonth();
    const firstYear = Math.min(thisYear - YEARS_BACK, month.getFullYear());
    const years = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => thisYear - i);

    return (
        <div ref={rootRef} className="relative mt-1.5">
            <div className="flex rounded-lg border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-sky-500/40 dark:border-slate-700 dark:bg-slate-950">
                <button
                    type="button"
                    disabled={disabled}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={toggle}
                    className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left text-sm outline-none disabled:opacity-50"
                >
                    <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400"
                    >
                        <rect x="3" y="5" width="18" height="16" rx="2" />
                        <path d="M3 10h18M8 3v4M16 3v4" />
                    </svg>
                    <span
                        className={`truncate ${hasValue ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}
                    >
                        {hasValue ? formatRange(from, to) : 'Klik untuk pilih tanggal awal & akhir'}
                    </span>
                </button>
                {hasValue && !disabled && (
                    <button
                        type="button"
                        onClick={() => apply('', '')}
                        className="px-3 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    >
                        Hapus
                    </button>
                )}
            </div>

            {open && (
                <div
                    role="dialog"
                    aria-label="Pilih rentang tanggal"
                    className="absolute left-0 z-30 mt-2 w-full max-w-md rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                >
                    <div className="flex flex-wrap gap-1.5">
                        {presets().map((preset) => (
                            <button
                                key={preset.label}
                                type="button"
                                onClick={() => apply(preset.from, preset.to)}
                                className="rounded-full border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                        <div>
                            <button
                                type="button"
                                aria-label="Tahun sebelumnya"
                                className={NAV_BUTTON}
                                onClick={() => moveMonth(-12)}
                            >
                                «
                            </button>
                            <button
                                type="button"
                                aria-label="Bulan sebelumnya"
                                className={NAV_BUTTON}
                                onClick={() => moveMonth(-1)}
                            >
                                ‹
                            </button>
                        </div>
                        <div className="flex items-center gap-1.5" aria-live="polite">
                            <select
                                aria-label="Pilih bulan"
                                value={month.getMonth()}
                                onChange={(e) => showMonth(month.getFullYear(), Number(e.target.value))}
                                className={MONTH_SELECT}
                            >
                                {MONTHS.map((name, index) => (
                                    <option
                                        key={name}
                                        value={index}
                                        disabled={month.getFullYear() === thisYear && index > thisMonth}
                                    >
                                        {name}
                                    </option>
                                ))}
                            </select>
                            <select
                                aria-label="Pilih tahun"
                                value={month.getFullYear()}
                                onChange={(e) => showMonth(Number(e.target.value), month.getMonth())}
                                className={MONTH_SELECT}
                            >
                                {years.map((year) => (
                                    <option key={year} value={year}>
                                        {year}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <button
                                type="button"
                                aria-label="Bulan berikutnya"
                                className={NAV_BUTTON}
                                disabled={month.getFullYear() === thisYear && month.getMonth() >= thisMonth}
                                onClick={() => moveMonth(1)}
                            >
                                ›
                            </button>
                            <button
                                type="button"
                                aria-label="Tahun berikutnya"
                                className={NAV_BUTTON}
                                disabled={month.getFullYear() >= thisYear}
                                onClick={() => showMonth(month.getFullYear() + 1, month.getMonth())}
                            >
                                »
                            </button>
                        </div>
                    </div>

                    <div className="mt-2 grid grid-cols-7 gap-y-1 text-center" onMouseLeave={() => setHovered(null)}>
                        {WEEKDAYS.map((day) => (
                            <div key={day} className="py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {day}
                            </div>
                        ))}
                        {monthDays(month).map((date) => {
                            const day = toIso(date);
                            const outside = date.getMonth() !== month.getMonth();
                            return (
                                <button
                                    key={day}
                                    type="button"
                                    disabled={day > today}
                                    aria-label={formatDay(day)}
                                    aria-pressed={isEdge(day)}
                                    onClick={() => pick(day)}
                                    onMouseEnter={() => setHovered(day)}
                                    onFocus={() => setHovered(day)}
                                    className={`h-8 text-xs tabular-nums disabled:cursor-not-allowed disabled:opacity-30 ${
                                        isEdge(day)
                                            ? 'rounded-md bg-sky-600 font-semibold text-white'
                                            : isInside(day)
                                              ? 'bg-sky-500/15 text-sky-800 dark:text-sky-200'
                                              : `rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 ${
                                                    outside
                                                        ? 'text-slate-400 dark:text-slate-600'
                                                        : 'text-slate-800 dark:text-slate-100'
                                                }`
                                    } ${day === today && !isEdge(day) ? 'font-bold underline underline-offset-2' : ''}`}
                                >
                                    {date.getDate()}
                                </button>
                            );
                        })}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {pendingStart
                                ? `Mulai ${formatDay(pendingStart)}. Sekarang pilih tanggal akhir.`
                                : 'Pilih tanggal awal, lalu tanggal akhir.'}
                        </p>
                        <button
                            type="button"
                            onClick={pickWholeMonth}
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                            Pilih seluruh {month.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
