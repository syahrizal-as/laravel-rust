import { Link, router } from '@inertiajs/react';
import { useMemo, useState } from 'react';
import AppLayout from '../layouts/AppLayout';
import TablePagination, { usePagination } from './TablePagination';
import { LiveRefreshBar } from './TelemetryCharts';

export interface ThreatKpiSummary {
    totalEvents: number;
    criticalAlerts: number;
    authFailures: number;
    authSuccess: number;
}

export interface EvolutionBucket {
    label: string;
    critical: number;
    warning: number;
    info: number;
    total: number;
}

export interface BreakdownSlice {
    name: string;
    count: number;
    color: string;
}

export interface TopServerEvolutionRow {
    label: string;
    counts: number[];
}

export interface SecurityAlertRow {
    id: number;
    serverId: number;
    serverLabel: string;
    ruleCode: string;
    category: string;
    title: string;
    reasonCode: string;
    resourceKey: string;
    evidence: unknown;
    severity: string;
    state: string;
    occurrenceCount: number;
    firstSeenAt: string;
    lastSeenAt: string;
    resolvedAt?: string | null;
}

export interface SecurityEventRow {
    id: string;
    source: string;
    kind: string;
    serverId: number;
    serverLabel: string;
    domain: string;
    ip: string | null;
    path?: string | null;
    userRef?: string | null;
    message: string;
    severity: string;
    occurredAt: string;
}

export interface ThreatHuntingData {
    range: string;
    kpis: ThreatKpiSummary;
    bucketLabels: string[];
    evolution: EvolutionBucket[];
    categoryBreakdown: BreakdownSlice[];
    topServers: BreakdownSlice[];
    topServerEvolution: TopServerEvolutionRow[];
    alerts: SecurityAlertRow[];
    events: SecurityEventRow[];
}

function formatWib(raw: string | null | undefined): string {
    if (!raw) return '-';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })} WIB`;
}

function severityBadge(severity: string): string {
    const s = severity.toLowerCase();
    if (s === 'critical' || s === 'error') {
        return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900';
    }
    if (s === 'warning') {
        return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900';
    }
    return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900';
}

function stateBadge(state: string): string {
    if (state === 'resolved') {
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900';
    }
    if (state === 'acked') {
        return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900';
    }
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900';
}

function kindBadge(kind: string): string {
    if (kind === 'login_failed' || kind === 'ssh_failed') {
        return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900';
    }
    if (kind === 'exception') {
        return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900';
    }
    if (kind === 'login_success') {
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900';
    }
    return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-900';
}

function DonutChart({ slices, emptyLabel = 'No data in window' }: { slices: BreakdownSlice[]; emptyLabel?: string }) {
    const total = slices.reduce((sum, s) => sum + s.count, 0);
    if (total === 0) {
        return (
            <div className="flex h-44 items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                {emptyLabel}
            </div>
        );
    }

    const size = 148;
    const stroke = 20;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    return (
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex shrink-0 items-center justify-center">
                <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
                    <circle
                        cx={size / 2}
                        cy={size / 2}
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={stroke}
                        className="text-slate-100 dark:text-slate-800"
                    />
                    {slices.map((slice) => {
                        const pct = slice.count / total;
                        const dash = pct * circumference;
                        const currentOffset = offset;
                        offset += dash;
                        return (
                            <circle
                                key={slice.name}
                                cx={size / 2}
                                cy={size / 2}
                                r={radius}
                                fill="none"
                                stroke={slice.color}
                                strokeWidth={stroke}
                                strokeDasharray={`${dash} ${circumference - dash}`}
                                strokeDashoffset={-currentOffset}
                            />
                        );
                    })}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {total}
                    </span>
                    <span className="text-[10px] uppercase tracking-wider text-slate-400">total</span>
                </div>
            </div>

            <div className="w-full min-w-0 space-y-1.5">
                {slices.map((slice) => {
                    const pct = Math.round((slice.count / total) * 100);
                    return (
                        <div key={slice.name} className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex min-w-0 items-center gap-2">
                                <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: slice.color }}
                                />
                                <span className="truncate text-slate-700 dark:text-slate-300" title={slice.name}>
                                    {slice.name}
                                </span>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                                {slice.count} ({pct}%)
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function StackedEvolutionChart({
    buckets,
    series,
    getValues,
}: {
    buckets: string[];
    series: { label: string; color: string }[];
    getValues: (bucketIndex: number) => number[];
}) {
    const totals = buckets.map((_, idx) => getValues(idx).reduce((a, b) => a + b, 0));
    const maxTotal = Math.max(1, ...totals);

    if (buckets.length === 0) {
        return (
            <div className="flex h-48 items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                No telemetry buckets available
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-end gap-3">
                {series.map((s) => (
                    <div
                        key={s.label}
                        className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300"
                    >
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
                        <span>{s.label}</span>
                    </div>
                ))}
            </div>

            <div className="flex h-44 items-end gap-1.5 rounded-lg border border-slate-100 bg-slate-50/70 px-3 pt-4 pb-2 dark:border-slate-800 dark:bg-slate-950/40">
                {buckets.map((label, idx) => {
                    const vals = getValues(idx);
                    const total = totals[idx];
                    const heightPct = total > 0 ? Math.max(6, Math.round((total / maxTotal) * 100)) : 2;
                    return (
                        <div
                            key={`${label}-${idx}`}
                            className="group relative flex h-full flex-1 flex-col items-center justify-end"
                            title={`${label} WIB — Total: ${total}`}
                        >
                            <div
                                className="flex w-full max-w-[34px] flex-col-reverse overflow-hidden rounded-t-sm transition-opacity group-hover:opacity-85"
                                style={{ height: `${heightPct}%` }}
                            >
                                {vals.map((v, sIdx) => {
                                    if (v <= 0 || total <= 0) return null;
                                    const segPct = (v / total) * 100;
                                    return (
                                        <div
                                            key={`${series[sIdx]?.label ?? sIdx}`}
                                            style={{
                                                height: `${segPct}%`,
                                                backgroundColor: series[sIdx]?.color ?? '#94a3b8',
                                            }}
                                        />
                                    );
                                })}
                                {total === 0 && <div className="h-full w-full bg-slate-200 dark:bg-slate-800" />}
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 dark:text-slate-500">
                <span>{buckets[0]} WIB</span>
                {buckets.length > 2 && <span>{buckets[Math.floor(buckets.length / 2)]} WIB</span>}
                {buckets.length > 1 && <span>{buckets[buckets.length - 1]} WIB</span>}
            </div>
        </div>
    );
}

export function ThreatHuntingView({ data }: { data: ThreatHuntingData }) {
    const [activeTab, setActiveTab] = useState<'dashboard' | 'events'>('dashboard');
    const [search, setSearch] = useState('');
    const [eventFilter, setEventFilter] = useState<'all' | 'login_failed' | 'login_success' | 'exception' | 'access'>(
        'all',
    );
    const [selectedAlert, setSelectedAlert] = useState<SecurityAlertRow | null>(null);
    const [selectedEvent, setSelectedEvent] = useState<SecurityEventRow | null>(null);

    const changeRange = (range: string) => {
        router.get('/security-posture', { range }, { preserveState: true, preserveScroll: true });
    };

    const filteredAlerts = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return data.alerts;
        return data.alerts.filter(
            (a) =>
                a.serverLabel.toLowerCase().includes(q) ||
                a.ruleCode.toLowerCase().includes(q) ||
                a.reasonCode.toLowerCase().includes(q) ||
                a.resourceKey.toLowerCase().includes(q) ||
                a.category.toLowerCase().includes(q) ||
                a.title.toLowerCase().includes(q) ||
                a.severity.toLowerCase().includes(q) ||
                a.state.toLowerCase().includes(q),
        );
    }, [data.alerts, search]);

    const filteredEvents = useMemo(() => {
        const q = search.trim().toLowerCase();
        return data.events.filter((e) => {
            if (eventFilter === 'login_failed' && e.kind !== 'login_failed' && e.kind !== 'ssh_failed') {
                return false;
            }
            if (eventFilter === 'login_success' && e.kind !== 'login_success') return false;
            if (eventFilter === 'exception' && e.kind !== 'exception') return false;
            if (eventFilter === 'access' && e.source !== 'access') return false;

            if (!q) return true;
            return (
                e.serverLabel.toLowerCase().includes(q) ||
                e.domain.toLowerCase().includes(q) ||
                e.kind.toLowerCase().includes(q) ||
                e.message.toLowerCase().includes(q) ||
                (e.path ?? '').toLowerCase().includes(q) ||
                (e.userRef ?? '').toLowerCase().includes(q) ||
                (e.ip ?? '').toLowerCase().includes(q)
            );
        });
    }, [data.events, eventFilter, search]);

    const alertPagination = usePagination(filteredAlerts, 10);
    const eventPagination = usePagination(filteredEvents, 10);

    const severitySeries = [
        { label: 'Critical', color: '#e11d48' },
        { label: 'Warning', color: '#f59e0b' },
        { label: 'Info / Auth', color: '#0284c7' },
    ];

    const topServerSeries = data.topServers.map((s) => ({
        label: s.name,
        color: s.color,
    }));

    return (
        <AppLayout title="Security Posture & Threat Hunting">
            <div className="space-y-5">
                {/* Top toolbar */}
                <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-4">
                        <div className="flex items-center gap-2">
                            <span className="inline-flex h-6 items-center rounded-md bg-sky-50 px-2.5 text-xs font-semibold text-sky-700 ring-1 ring-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-900">
                                Threat Hunting
                            </span>
                        </div>

                        <div className="flex items-center gap-1 border-l border-slate-200 pl-4 dark:border-slate-800">
                            <button
                                type="button"
                                onClick={() => setActiveTab('dashboard')}
                                className={`cursor-pointer border-b-2 px-3 py-1.5 text-xs font-semibold transition ${
                                    activeTab === 'dashboard'
                                        ? 'border-sky-600 text-sky-700 dark:border-sky-400 dark:text-sky-300'
                                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                                }`}
                            >
                                Dashboard
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('events')}
                                className={`cursor-pointer border-b-2 px-3 py-1.5 text-xs font-semibold transition ${
                                    activeTab === 'events'
                                        ? 'border-sky-600 text-sky-700 dark:border-sky-400 dark:text-sky-300'
                                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                                }`}
                            >
                                Events ({data.events.length})
                            </button>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        <input
                            type="search"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Filter server, domain, rule, IP..."
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-sky-500 focus:bg-white sm:w-56 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />

                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
                            {(['24h', '7d', '30d'] as const).map((r) => (
                                <button
                                    key={r}
                                    type="button"
                                    onClick={() => changeRange(r)}
                                    className={`cursor-pointer rounded-md px-2.5 py-1 font-mono text-xs font-medium transition ${
                                        data.range === r
                                            ? 'bg-white text-sky-700 shadow-xs dark:bg-slate-800 dark:text-sky-300'
                                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                                    }`}
                                >
                                    {r}
                                </button>
                            ))}
                        </div>

                        <Link
                            href="/admin/security-scanner"
                            className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Domain Scanner
                        </Link>
                    </div>
                </div>

                <LiveRefreshBar intervalSeconds={30} />

                {/* 4 KPI Strip */}
                <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:grid-cols-4 md:divide-x md:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                    <div className="px-5 py-4 text-center">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Total Events &amp; Alerts ({data.range})
                        </div>
                        <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
                            {data.kpis.totalEvents.toLocaleString('id-ID')}
                        </div>
                    </div>
                    <div className="px-5 py-4 text-center">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Critical Open Alerts
                        </div>
                        <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                            {data.kpis.criticalAlerts.toLocaleString('id-ID')}
                        </div>
                    </div>
                    <div className="px-5 py-4 text-center">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Authentication Failures
                        </div>
                        <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                            {data.kpis.authFailures.toLocaleString('id-ID')}
                        </div>
                    </div>
                    <div className="px-5 py-4 text-center">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Authentication Success
                        </div>
                        <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {data.kpis.authSuccess.toLocaleString('id-ID')}
                        </div>
                    </div>
                </div>

                {activeTab === 'dashboard' ? (
                    <>
                        {/* Charts Row 1 */}
                        <div className="grid gap-5 lg:grid-cols-12">
                            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-3 flex items-center justify-between">
                                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Alerts &amp; Events Evolution
                                    </h2>
                                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                        {data.range} · WIB
                                    </span>
                                </div>
                                <StackedEvolutionChart
                                    buckets={data.evolution.map((e) => e.label)}
                                    series={severitySeries}
                                    getValues={(idx) => [
                                        data.evolution[idx]?.critical ?? 0,
                                        data.evolution[idx]?.warning ?? 0,
                                        data.evolution[idx]?.info ?? 0,
                                    ]}
                                />
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-3 flex items-center justify-between">
                                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Threat &amp; Incident Breakdown
                                    </h2>
                                    <span className="text-[11px] text-slate-400">By category</span>
                                </div>
                                <DonutChart slices={data.categoryBreakdown} emptyLabel="No incidents in window" />
                            </div>
                        </div>

                        {/* Charts Row 2 */}
                        <div className="grid gap-5 lg:grid-cols-12">
                            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-3 flex items-center justify-between">
                                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Top 5 Servers
                                    </h2>
                                    <span className="text-[11px] text-slate-400">Alerts &amp; events</span>
                                </div>
                                <DonutChart slices={data.topServers} emptyLabel="No server activity in window" />
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-3 flex items-center justify-between">
                                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Events Evolution — Top 5 Servers
                                    </h2>
                                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                        {data.range} · WIB
                                    </span>
                                </div>
                                <StackedEvolutionChart
                                    buckets={data.topServerEvolution.map((b) => b.label)}
                                    series={topServerSeries}
                                    getValues={(idx) => data.topServerEvolution[idx]?.counts ?? []}
                                />
                            </div>
                        </div>

                        {/* Security Alerts Table */}
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
                            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                                <div>
                                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                        Security Alerts
                                    </h2>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Alert terbaru dalam jendela {data.range} (waktu WIB)
                                    </p>
                                </div>
                                <Link
                                    href="/alerts"
                                    className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                                >
                                    Triage di /alerts →
                                </Link>
                            </div>

                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                        <tr>
                                            <th className="px-4 py-3">Time (WIB)</th>
                                            <th className="px-4 py-3">Server</th>
                                            <th className="px-4 py-3">Category</th>
                                            <th className="px-4 py-3">Description</th>
                                            <th className="px-4 py-3">Count</th>
                                            <th className="px-4 py-3">Severity</th>
                                            <th className="px-4 py-3">State</th>
                                            <th className="px-4 py-3">Rule</th>
                                            <th className="px-4 py-3 text-right">Detail</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                        {alertPagination.paginatedItems.length === 0 ? (
                                            <tr>
                                                <td
                                                    colSpan={9}
                                                    className="px-4 py-8 text-center text-slate-400 dark:text-slate-500"
                                                >
                                                    Tidak ada alert yang cocok pada periode ini.
                                                </td>
                                            </tr>
                                        ) : (
                                            alertPagination.paginatedItems.map((alert) => (
                                                <tr
                                                    key={alert.id}
                                                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                                                >
                                                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                                        {formatWib(alert.lastSeenAt)}
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900 dark:text-white">
                                                        <Link
                                                            href={`/servers/${alert.serverId}`}
                                                            className="text-sky-600 hover:underline dark:text-sky-400"
                                                        >
                                                            {alert.serverLabel}
                                                        </Link>
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3 text-slate-700 dark:text-slate-300">
                                                        {alert.category}
                                                    </td>
                                                    <td className="max-w-md truncate px-4 py-3 text-slate-800 dark:text-slate-200">
                                                        <button
                                                            type="button"
                                                            onClick={() => setSelectedAlert(alert)}
                                                            className="cursor-pointer truncate text-left hover:text-sky-600 hover:underline dark:hover:text-sky-400"
                                                        >
                                                            {alert.title}
                                                        </button>
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                                        {alert.occurrenceCount}
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3">
                                                        <span
                                                            className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${severityBadge(alert.severity)}`}
                                                        >
                                                            {alert.severity}
                                                        </span>
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3">
                                                        <span
                                                            className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${stateBadge(alert.state)}`}
                                                        >
                                                            {alert.state}
                                                        </span>
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-sky-600 dark:text-sky-400">
                                                        <Link href={`/alerts/${alert.id}`} className="hover:underline">
                                                            {alert.ruleCode}
                                                        </Link>
                                                    </td>
                                                    <td className="whitespace-nowrap px-4 py-3 text-right">
                                                        <button
                                                            type="button"
                                                            onClick={() => setSelectedAlert(alert)}
                                                            className="cursor-pointer rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                                        >
                                                            Detail
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            <TablePagination
                                total={filteredAlerts.length}
                                page={alertPagination.page}
                                pageSize={alertPagination.pageSize}
                                onPageChange={alertPagination.setPage}
                                onPageSizeChange={alertPagination.setPageSize}
                            />
                        </div>
                    </>
                ) : (
                    /* Events Tab */
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                            <div>
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Unified Security Events
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Gabungan `domain_events` (auth &amp; exception) dan `access_events` (UFW / SSH)
                                </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                                {(
                                    [
                                        ['all', 'Semua'],
                                        ['login_failed', 'Auth Failed'],
                                        ['login_success', 'Auth Success'],
                                        ['exception', 'Exception'],
                                        ['access', 'Firewall / Access'],
                                    ] as const
                                ).map(([key, label]) => (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => setEventFilter(key)}
                                        className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                                            eventFilter === key
                                                ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                        }`}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                    <tr>
                                        <th className="px-4 py-3">Time (WIB)</th>
                                        <th className="px-4 py-3">Server</th>
                                        <th className="px-4 py-3">Domain / Target</th>
                                        <th className="px-4 py-3">Kind</th>
                                        <th className="px-4 py-3">Source IP</th>
                                        <th className="px-4 py-3">Severity</th>
                                        <th className="px-4 py-3">Message</th>
                                        <th className="px-4 py-3 text-right">Detail</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {eventPagination.paginatedItems.length === 0 ? (
                                        <tr>
                                            <td
                                                colSpan={8}
                                                className="px-4 py-8 text-center text-slate-400 dark:text-slate-500"
                                            >
                                                Belum ada security event yang cocok pada filter ini.
                                            </td>
                                        </tr>
                                    ) : (
                                        eventPagination.paginatedItems.map((ev) => (
                                            <tr key={ev.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                                                <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                                    {formatWib(ev.occurredAt)}
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900 dark:text-white">
                                                    <Link
                                                        href={`/servers/${ev.serverId}`}
                                                        className="text-sky-600 hover:underline dark:text-sky-400"
                                                    >
                                                        {ev.serverLabel}
                                                    </Link>
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                                    {ev.domain}
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3">
                                                    <span
                                                        className={`inline-flex rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${kindBadge(ev.kind)}`}
                                                    >
                                                        {ev.kind}
                                                    </span>
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                                    {ev.ip ?? '-'}
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3">
                                                    <span
                                                        className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${severityBadge(ev.severity)}`}
                                                    >
                                                        {ev.severity}
                                                    </span>
                                                </td>
                                                <td
                                                    className="max-w-md truncate px-4 py-3 text-slate-700 dark:text-slate-300"
                                                    title={ev.message}
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedEvent(ev)}
                                                        className="max-w-md cursor-pointer truncate text-left hover:text-sky-600 hover:underline dark:hover:text-sky-400"
                                                    >
                                                        {ev.message}
                                                    </button>
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedEvent(ev)}
                                                        className="cursor-pointer rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                                    >
                                                        Detail
                                                    </button>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                        <TablePagination
                            total={filteredEvents.length}
                            page={eventPagination.page}
                            pageSize={eventPagination.pageSize}
                            onPageChange={eventPagination.setPage}
                            onPageSizeChange={eventPagination.setPageSize}
                        />
                    </div>
                )}
            </div>

            {/* Alert Detail Modal */}
            {selectedAlert && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
                    onClick={() => setSelectedAlert(null)}
                >
                    <div
                        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <span
                                        className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${severityBadge(selectedAlert.severity)}`}
                                    >
                                        {selectedAlert.severity}
                                    </span>
                                    <span
                                        className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${stateBadge(selectedAlert.state)}`}
                                    >
                                        {selectedAlert.state}
                                    </span>
                                    <span className="font-mono text-xs font-semibold text-sky-600 dark:text-sky-400">
                                        {selectedAlert.ruleCode}
                                    </span>
                                </div>
                                <h3 className="mt-2 text-base font-semibold text-slate-900 dark:text-white">
                                    {selectedAlert.title}
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedAlert(null)}
                                className="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                            >
                                Tutup
                            </button>
                        </div>

                        <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Server</div>
                                <div className="mt-1 font-medium text-slate-900 dark:text-white">
                                    {selectedAlert.serverLabel}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Reason Code</div>
                                <div className="mt-1 font-mono text-slate-800 dark:text-slate-200">
                                    {selectedAlert.reasonCode}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Resource Key</div>
                                <div className="mt-1 break-all font-mono text-slate-800 dark:text-slate-200">
                                    {selectedAlert.resourceKey}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">First Seen (WIB)</div>
                                <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                    {formatWib(selectedAlert.firstSeenAt)}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Last Seen (WIB)</div>
                                <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                    {formatWib(selectedAlert.lastSeenAt)}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Occurrences</div>
                                <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-white">
                                    {selectedAlert.occurrenceCount}x
                                </div>
                            </div>
                        </div>

                        <div className="mt-4">
                            <div className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                                Evidence &amp; Root Cause Payload
                            </div>
                            <pre className="max-h-72 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-emerald-300 dark:border-slate-800">
                                {JSON.stringify(selectedAlert.evidence, null, 2)}
                            </pre>
                        </div>

                        <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                            <Link
                                href={`/servers/${selectedAlert.serverId}`}
                                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Buka Server
                            </Link>
                            <Link
                                href={`/alerts/${selectedAlert.id}`}
                                className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-700"
                            >
                                Triage Alert →
                            </Link>
                        </div>
                    </div>
                </div>
            )}

            {/* Event Detail Modal */}
            {selectedEvent && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
                    onClick={() => setSelectedEvent(null)}
                >
                    <div
                        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <span
                                        className={`inline-flex rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${kindBadge(selectedEvent.kind)}`}
                                    >
                                        {selectedEvent.kind}
                                    </span>
                                    <span
                                        className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${severityBadge(selectedEvent.severity)}`}
                                    >
                                        {selectedEvent.severity}
                                    </span>
                                    <span className="font-mono text-xs text-slate-500">
                                        {selectedEvent.id} · {selectedEvent.source}
                                    </span>
                                </div>
                                <h3 className="mt-2 text-base font-semibold text-slate-900 dark:text-white">
                                    Detail Security Event — {selectedEvent.domain}
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedEvent(null)}
                                className="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                            >
                                Tutup
                            </button>
                        </div>

                        <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Server</div>
                                <div className="mt-1 font-medium text-slate-900 dark:text-white">
                                    {selectedEvent.serverLabel}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Domain / Target</div>
                                <div className="mt-1 break-all font-mono text-slate-800 dark:text-slate-200">
                                    {selectedEvent.domain}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Source IP</div>
                                <div className="mt-1 font-mono text-slate-800 dark:text-slate-200">
                                    {selectedEvent.ip ?? '-'}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Path / Endpoint</div>
                                <div className="mt-1 break-all font-mono text-slate-800 dark:text-slate-200">
                                    {selectedEvent.path ?? '-'}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">User Ref</div>
                                <div className="mt-1 break-all font-mono text-slate-800 dark:text-slate-200">
                                    {selectedEvent.userRef ?? '-'}
                                </div>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950/60">
                                <div className="text-[11px] text-slate-500">Time (WIB)</div>
                                <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                    {formatWib(selectedEvent.occurredAt)}
                                </div>
                            </div>
                        </div>

                        <div className="mt-4">
                            <div className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                                Full Error / Event Message
                            </div>
                            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-amber-200 dark:border-slate-800">
                                {selectedEvent.message}
                            </pre>
                        </div>

                        <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                            <Link
                                href={`/servers/${selectedEvent.serverId}`}
                                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Buka Server →
                            </Link>
                        </div>
                    </div>
                </div>
            )}
        </AppLayout>
    );
}
