import type { IpGeoMap } from '../../components/IpGeoBadge';
import { CARD } from '../../components/traffic/events';
import { formatCoverage, formatNumber, openIncidents, type WeeklyServerRow } from '../../components/weekly/report';
import { ServerHealthTable } from '../../components/weekly/ServerHealthTable';
import { SshAttackSources } from '../../components/weekly/SshAttackSources';
import AppLayout from '../../layouts/AppLayout';

interface WeeklyReportProps {
    report: {
        window_days: number;
        generated_at: string;
        servers: WeeklyServerRow[];
    };
    ipGeo?: IpGeoMap;
}

function formatWib(raw: string): string {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
        return raw;
    }
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    })} WIB`;
}

function sum(servers: WeeklyServerRow[], value: (row: WeeklyServerRow) => number): number {
    return servers.reduce((total, row) => total + value(row), 0);
}

function average(values: (number | null)[]): number | null {
    const known = values.filter((value) => value !== null);
    return known.length > 0 ? known.reduce((total, value) => total + value, 0) / known.length : null;
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
    return (
        <div className={`${CARD} p-5`}>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
            <div className="mt-1 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">{value}</div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>
        </div>
    );
}

export default function WeeklyReport({ report, ipGeo = {} }: WeeklyReportProps) {
    const { servers } = report;
    const probes = sum(servers, (row) => row.probes_7d);
    const succeeded = sum(servers, (row) => row.probes_success_7d);
    const failed = sum(servers, (row) => row.probes_failed_7d);
    const opened = sum(servers, (row) => row.alerts_opened_7d);
    const resolved = sum(servers, (row) => row.alerts_resolved_7d);
    const ram = average(servers.map((row) => row.avg_ram_used_pct));
    const load = average(servers.map((row) => row.avg_cpu_load_1m));
    const bans = sum(servers, (row) => row.fail2ban_cumulative_since_start ?? 0);
    const activeBans = sum(servers, (row) => row.fail2ban_banned_ips.length);

    return (
        <AppLayout title="Weekly Report">
            <div className="space-y-6">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                    {report.window_days} hari terakhir, dibuat {formatWib(report.generated_at)}
                </p>

                <section aria-label="Ringkasan" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard
                        label="Insiden belum selesai"
                        value={formatNumber(sum(servers, openIncidents))}
                        hint={`${formatNumber(opened)} dibuka, ${formatNumber(resolved)} selesai`}
                    />
                    <StatCard
                        label="Probe sukses"
                        value={probes > 0 ? formatCoverage((succeeded / probes) * 100) : '–'}
                        hint={`${formatNumber(failed)} gagal dari ${formatNumber(probes)} pemeriksaan`}
                    />
                    <StatCard
                        label="RAM rata-rata"
                        value={ram !== null ? `${formatNumber(ram, 1)}%` : '–'}
                        hint={
                            load !== null
                                ? `Load rata-rata ${formatNumber(load, 2)} di ${servers.length} server`
                                : `${servers.length} server`
                        }
                    />
                    <StatCard
                        label="Total IP diblokir fail2ban"
                        value={formatNumber(bans)}
                        hint={`Sejak fail2ban menyala, ${formatNumber(activeBans)} masih diblokir`}
                    />
                </section>

                <ServerHealthTable servers={servers} />

                <SshAttackSources servers={servers} ipGeo={ipGeo} />
            </div>
        </AppLayout>
    );
}
