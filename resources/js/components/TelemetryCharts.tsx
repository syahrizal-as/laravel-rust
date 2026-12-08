import { router } from '@inertiajs/react';
import { useEffect, useId, useState } from 'react';

interface LiveRefreshBarProps {
    intervalSeconds?: number;
    label?: string;
}

export function LiveRefreshBar({ intervalSeconds = 10, label = 'Realtime Telemetry' }: LiveRefreshBarProps) {
    const [live, setLive] = useState(true);
    const [syncing, setSyncing] = useState(false);
    const [lastSync, setLastSync] = useState(() =>
        new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }),
    );

    const triggerRefresh = () => {
        setSyncing(true);
        router.reload({
            onFinish: () => {
                setSyncing(false);
                setLastSync(
                    new Date().toLocaleTimeString('id-ID', {
                        timeZone: 'Asia/Jakarta',
                        hour12: false,
                    }),
                );
            },
        });
    };

    useEffect(() => {
        if (!live) {
            return;
        }
        const timer = window.setInterval(() => {
            triggerRefresh();
        }, intervalSeconds * 1000);
        return () => window.clearInterval(timer);
    }, [live, intervalSeconds]);

    return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
            <div className="flex items-center gap-2.5 text-xs">
                <span className="relative flex h-2.5 w-2.5">
                    {live && (
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    )}
                    <span
                        className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                            live ? 'bg-emerald-500' : 'bg-slate-400'
                        }`}
                    />
                </span>
                <span className="font-medium text-slate-700 dark:text-slate-200">{label}</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    · Updated {lastSync} WIB
                </span>
            </div>

            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={() => setLive((v) => !v)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                        live
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                >
                    {live ? `LIVE (${intervalSeconds}s)` : 'PAUSED'}
                </button>
                <button
                    type="button"
                    onClick={triggerRefresh}
                    disabled={syncing}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                    {syncing ? 'Syncing...' : 'Refresh'}
                </button>
            </div>
        </div>
    );
}

interface AreaTrendChartProps {
    title: string;
    subtitle?: string;
    values: number[];
    labels?: string[];
    unit?: string;
    color?: 'emerald' | 'sky' | 'amber' | 'rose';
    maxScale?: number;
}

function formatChartTime(raw: string): string {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
        return raw;
    }
    return parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

const STROKE_COLORS = {
    emerald: '#10b981',
    sky: '#0ea5e9',
    amber: '#f59e0b',
    rose: '#f43f5e',
};

export function AreaTrendChart({
    title,
    subtitle,
    values,
    labels,
    unit = '',
    color = 'emerald',
    maxScale,
}: AreaTrendChartProps) {
    const gradId = useId();
    const stroke = STROKE_COLORS[color];
    const latest = values.length > 0 ? values[values.length - 1] : null;
    const min = values.length > 0 ? Math.min(...values) : null;
    const max = values.length > 0 ? Math.max(...values) : null;

    const width = 420;
    const height = 110;
    const padX = 6;
    const padY = 10;

    const yMax = maxScale ?? Math.max(max ?? 1, 0.1) * 1.15;
    const yMin = 0;

    const points =
        values.length === 1
            ? [
                  { x: padX, y: height - padY - ((values[0] - yMin) / (yMax - yMin || 1)) * (height - padY * 2) },
                  {
                      x: width - padX,
                      y: height - padY - ((values[0] - yMin) / (yMax - yMin || 1)) * (height - padY * 2),
                  },
              ]
            : values.map((val, idx) => {
                  const x = padX + (idx / Math.max(values.length - 1, 1)) * (width - padX * 2);
                  const ratio = (val - yMin) / (yMax - yMin || 1);
                  const y = height - padY - Math.min(Math.max(ratio, 0), 1) * (height - padY * 2);
                  return { x, y };
              });

    const linePath =
        points.length > 0
            ? points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
            : '';

    const areaPath =
        points.length > 0
            ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
            : '';

    return (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
            <div className="flex items-start justify-between gap-2">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
                    {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
                </div>
                <div className="text-right">
                    <div className="font-mono text-lg font-semibold text-slate-900 dark:text-white">
                        {latest !== null ? `${latest.toFixed(2).replace(/\.00$/, '')}${unit}` : 'N/A'}
                    </div>
                    {min !== null && max !== null && (
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            min {min.toFixed(1)} · max {max.toFixed(1)}
                            {unit}
                        </div>
                    )}
                </div>
            </div>

            <div className="mt-4">
                {values.length === 0 ? (
                    <div className="flex h-[110px] items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-400 dark:border-slate-800">
                        Waiting for telemetry samples...
                    </div>
                ) : (
                    <svg viewBox={`0 0 ${width} ${height}`} className="h-[110px] w-full overflow-visible">
                        <defs>
                            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
                                <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
                            </linearGradient>
                        </defs>
                        <line
                            x1={padX}
                            y1={height * 0.25}
                            x2={width - padX}
                            y2={height * 0.25}
                            stroke="currentColor"
                            className="text-slate-200 dark:text-slate-800"
                            strokeDasharray="3 3"
                        />
                        <line
                            x1={padX}
                            y1={height * 0.65}
                            x2={width - padX}
                            y2={height * 0.65}
                            stroke="currentColor"
                            className="text-slate-200 dark:text-slate-800"
                            strokeDasharray="3 3"
                        />
                        <path d={areaPath} fill={`url(#${gradId})`} />
                        <path d={linePath} fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
                        {points.map((pt, i) => (
                            <circle key={i} cx={pt.x} cy={pt.y} r={i === points.length - 1 ? 3.5 : 2} fill={stroke}>
                                <title>
                                    {labels?.[i] ? `${formatChartTime(labels[i])} WIB — ` : ''}
                                    {values[i]}
                                    {unit}
                                </title>
                            </circle>
                        ))}
                    </svg>
                )}
                {labels && labels.length > 0 && values.length > 0 && (
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                        <span>{formatChartTime(labels[0])} WIB</span>
                        {labels.length > 1 && <span>{formatChartTime(labels[labels.length - 1])} WIB</span>}
                    </div>
                )}
            </div>
        </div>
    );
}

interface GaugeRingProps {
    label: string;
    percent: number | null;
    detail: string;
    higherIsBetter?: boolean;
    centerText?: string;
}

export function GaugeRing({ label, percent, detail, higherIsBetter = false, centerText }: GaugeRingProps) {
    const safePct = percent !== null ? Math.min(Math.max(percent, 0), 100) : 0;
    const radius = 26;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (safePct / 100) * circumference;

    const strokeClass =
        percent === null
            ? 'text-slate-300 dark:text-slate-700'
            : higherIsBetter
              ? safePct >= 85
                  ? 'text-emerald-500'
                  : safePct >= 60
                    ? 'text-amber-500'
                    : 'text-rose-500'
              : safePct >= 90
                ? 'text-rose-500'
                : safePct >= 75
                  ? 'text-amber-500'
                  : 'text-emerald-500';

    return (
        <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
            <div className="relative h-16 w-16 shrink-0">
                <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
                    <circle
                        cx="32"
                        cy="32"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="6"
                        className="text-slate-200 dark:text-slate-800"
                    />
                    <circle
                        cx="32"
                        cy="32"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="6"
                        strokeDasharray={circumference}
                        strokeDashoffset={offset}
                        strokeLinecap="round"
                        className={strokeClass}
                    />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center font-mono text-xs font-semibold text-slate-900 dark:text-white">
                    {centerText ?? (percent !== null ? `${Math.round(safePct)}%` : 'N/A')}
                </div>
            </div>
            <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-white">{detail}</div>
            </div>
        </div>
    );
}
