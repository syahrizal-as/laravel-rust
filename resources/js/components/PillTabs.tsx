interface PillTabsProps<T extends string> {
    label: string;
    options: readonly { value: T; label: string }[];
    value: T;
    onChange: (value: T) => void;
}

export function PillTabs<T extends string>({ label, options, value, onChange }: PillTabsProps<T>) {
    return (
        <div
            role="group"
            aria-label={label}
            className="inline-flex max-w-full overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-950"
        >
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    onClick={() => onChange(option.value)}
                    className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        value === option.value
                            ? 'bg-white text-sky-700 shadow-sm dark:bg-slate-800 dark:text-sky-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
