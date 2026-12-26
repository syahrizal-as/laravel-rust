export interface HourlyCount {
    hour: string;
    logged: number;
    checked: number;
}

const hourFormat = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
});
const dayFormat = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
});

const SERIES = [
    { key: 'checked', label: 'Checked', color: 'bg-amber-500 dark:bg-amber-400' },
    { key: 'logged', label: 'Logged', color: 'bg-slate-400 dark:bg-slate-500' },
] as const;

export function HourlyChart({ hours }: { hours: HourlyCount[] }) {
    const busiest = Math.max(1, ...hours.map((hour) => hour.logged + hour.checked));
    const labelEvery = Math.max(1, Math.ceil(hours.length / 8));

    return (
        <figure>
            <figcaption className="flex items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span>Request per jam (WIB), tertinggi {busiest.toLocaleString('id-ID')}</span>
                <span className="flex gap-3">
                    {SERIES.map((series) => (
                        <span key={series.key} className="inline-flex items-center gap-1.5">
                            <span className={`h-2.5 w-2.5 rounded-sm ${series.color}`} aria-hidden />
                            {series.label}
                        </span>
                    ))}
                </span>
            </figcaption>

            <div className="mt-3 flex h-36 border-b border-slate-200 dark:border-slate-700" aria-hidden>
                {hours.map((hour, index) => (
                    <div
                        key={hour.hour}
                        className="group relative flex h-full flex-1 flex-col items-center justify-end px-px hover:bg-slate-100 dark:hover:bg-slate-800/60"
                    >
                        <div
                            className="flex w-full max-w-10 flex-col gap-0.5 overflow-hidden rounded-t"
                            style={{ height: `${((hour.logged + hour.checked) / busiest) * 100}%` }}
                        >
                            {SERIES.map(
                                (series) =>
                                    hour[series.key] > 0 && (
                                        <div
                                            key={series.key}
                                            className={`min-h-0.5 ${series.color}`}
                                            style={{ flexGrow: hour[series.key], flexBasis: 0 }}
                                        />
                                    ),
                            )}
                        </div>
                        <div
                            className={`pointer-events-none absolute top-0 z-10 hidden w-max rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-lg group-hover:block dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 ${
                                index < hours.length / 2 ? 'left-full' : 'right-full'
                            }`}
                        >
                            <div className="font-medium text-slate-900 dark:text-white">
                                {dayFormat.format(new Date(hour.hour))}
                            </div>
                            {SERIES.map((series) => (
                                <div key={series.key} className="mt-0.5 flex items-center gap-1.5 tabular-nums">
                                    <span className={`h-2 w-2 rounded-sm ${series.color}`} />
                                    {series.label}: {hour[series.key].toLocaleString('id-ID')}
                                </div>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
            <div className="mt-1 flex text-[11px] text-slate-500 tabular-nums dark:text-slate-400" aria-hidden>
                {hours.map((hour, index) => (
                    <span key={hour.hour} className="flex flex-1 justify-center">
                        <span className="w-0 text-center whitespace-nowrap">
                            {index % labelEvery === 0 && (
                                <span className="relative -left-4 inline-block w-8">
                                    {hourFormat.format(new Date(hour.hour))}
                                </span>
                            )}
                        </span>
                    </span>
                ))}
            </div>

            <table className="sr-only">
                <caption>Request per jam menurut verdict</caption>
                <thead>
                    <tr>
                        <th>Jam</th>
                        <th>Checked</th>
                        <th>Logged</th>
                    </tr>
                </thead>
                <tbody>
                    {hours.map((hour) => (
                        <tr key={hour.hour}>
                            <td>{dayFormat.format(new Date(hour.hour))}</td>
                            <td>{hour.checked}</td>
                            <td>{hour.logged}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </figure>
    );
}
