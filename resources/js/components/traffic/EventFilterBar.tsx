import { type FormEvent, useState } from 'react';
import { BUTTON, countryName, type EventFilters, type Preset } from './events';

const FIELDS = {
    path: { label: 'path', placeholder: 'Berisi, misalnya /.git' },
    ip: { label: 'ip', placeholder: 'IP lengkap, misalnya 203.0.113.9' },
    country: { label: 'country', placeholder: 'Kode 2 huruf, misalnya ID' },
    domain: { label: 'site', placeholder: 'Domain lengkap' },
    asn: { label: 'network', placeholder: 'Nomor ASN, misalnya 7713' },
    verdict: { label: 'verdict', placeholder: '' },
} as const;
type Field = keyof typeof FIELDS;

const PRESETS: { value: Preset | null; label: string }[] = [
    { value: null, label: 'All' },
    { value: 'harmful_content', label: 'Harmful content' },
    { value: 'login_attempts', label: 'Login attempts' },
    { value: 'logged_only', label: 'Logged only' },
];

const INPUT =
    'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white';

interface EventFilterBarProps {
    filters: EventFilters;
    onChange: (filters: EventFilters) => void;
}

export function EventFilterBar({ filters, onChange }: EventFilterBarProps) {
    const [field, setField] = useState<Field>('path');
    const [text, setText] = useState('');
    const [problem, setProblem] = useState<string | null>(null);
    const chips = (Object.keys(FIELDS) as Field[]).filter((key) => filters[key]);

    const add = (event: FormEvent) => {
        event.preventDefault();
        const value = text.trim().replace(field === 'asn' ? /^as/i : /^$/, '');
        if (!value) return;
        if (field === 'asn' && !/^\d+$/.test(value)) return setProblem('Isi network dengan nomor ASN.');
        if (field === 'country' && !/^[a-z]{2}$/i.test(value)) return setProblem('Isi country dengan kode 2 huruf.');
        setProblem(null);
        setText('');
        onChange({ ...filters, [field]: field === 'country' ? value.toUpperCase() : value });
    };

    return (
        <div className="space-y-3">
            <form onSubmit={add} className="flex flex-wrap gap-2">
                <select
                    aria-label="Kolom yang difilter"
                    value={field}
                    onChange={(event) => setField(event.target.value as Field)}
                    className={INPUT}
                >
                    {(Object.keys(FIELDS) as Field[]).map((key) => (
                        <option key={key} value={key}>
                            {FIELDS[key].label}
                        </option>
                    ))}
                </select>
                {field === 'verdict' ? (
                    <select
                        aria-label="Verdict"
                        value=""
                        onChange={(event) => onChange({ ...filters, verdict: event.target.value })}
                        className={`${INPUT} min-w-0 flex-1`}
                    >
                        <option value="" disabled>
                            Pilih verdict
                        </option>
                        <option value="checked">checked</option>
                        <option value="logged">logged</option>
                    </select>
                ) : (
                    <>
                        <input
                            type="search"
                            aria-label={`Nilai ${FIELDS[field].label}`}
                            value={text}
                            onChange={(event) => setText(event.target.value)}
                            placeholder={FIELDS[field].placeholder}
                            className={`${INPUT} min-w-0 flex-1 font-mono`}
                        />
                        <button type="submit" className={BUTTON}>
                            Tambah filter
                        </button>
                    </>
                )}
            </form>
            {problem && (
                <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
                    {problem}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
                {PRESETS.map((preset) => {
                    const active = (filters.preset ?? null) === preset.value;
                    return (
                        <button
                            key={preset.label}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onChange({ ...filters, preset: preset.value })}
                            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                                active
                                    ? 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                                    : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-white'
                            }`}
                        >
                            {preset.label}
                        </button>
                    );
                })}
            </div>

            {(chips.length > 0 || filters.preset) && (
                <div className="flex flex-wrap items-center gap-2">
                    {chips.map((key) => (
                        <span
                            key={key}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 py-1 pr-1 pl-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                            <span className="text-slate-500 dark:text-slate-400">{FIELDS[key].label}</span>
                            <span
                                className="truncate font-mono"
                                title={key === 'country' ? countryName(String(filters.country)) : undefined}
                            >
                                {String(filters[key])}
                            </span>
                            <button
                                type="button"
                                aria-label={`Hapus filter ${FIELDS[key].label}`}
                                onClick={() => onChange({ ...filters, [key]: null })}
                                className="rounded px-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
                            >
                                ×
                            </button>
                        </span>
                    ))}
                    <button
                        type="button"
                        onClick={() => onChange({})}
                        className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-300"
                    >
                        Clear all
                    </button>
                </div>
            )}
        </div>
    );
}
