import type { Verdict } from './events';

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
    const checked = verdict === 'checked';
    return (
        <span
            title={checked ? 'Ditolak oleh aplikasi sendiri' : 'Hanya dicatat, tidak ditolak'}
            className={`inline-block w-18 shrink-0 rounded-full border px-2 py-0.5 text-center text-[11px] font-semibold ${
                checked
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
        >
            {checked ? 'Checked' : 'Logged'}
        </span>
    );
}
