export function PauseButton({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
    return (
        <button
            type="button"
            aria-pressed={paused}
            onClick={onToggle}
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
    );
}
