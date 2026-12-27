export interface WeeklyServerRow {
    server_id: number;
    label: string;
    hostname: string;
    lifecycle_status: string;
    probes_7d: number;
    probes_success_7d: number;
    probes_failed_7d: number;
    coverage_percent_7d: number | null;
    avg_cpu_load_1m: number | null;
    avg_ram_used_pct: number | null;
    latest_disk_pct: number | null;
    alerts_opened_7d: number;
    alerts_resolved_7d: number;
    fail2ban_snapshot: string;
    fail2ban_cumulative_since_start: number | null;
    fail2ban_banned_ips: string[];
    ssh_failed_sources: { ip: string; attempts: number }[];
}

export type Level = 'ok' | 'warning' | 'critical';

export interface Issue {
    level: Exclude<Level, 'ok'>;
    label: string;
}

const RANK: Record<Level, number> = { ok: 0, warning: 1, critical: 2 };

/** Same limits as the DISK_HIGH and DISK_CRITICAL alert rules. */
export function diskLevel(percent: number | null): Level {
    if (percent === null || percent < 85) return 'ok';
    return percent >= 92 ? 'critical' : 'warning';
}

export function ramLevel(percent: number | null): Level {
    return percent !== null && percent >= 90 ? 'warning' : 'ok';
}

export function coverageLevel(percent: number | null): Level {
    if (percent === null || percent >= 95) return 'ok';
    return percent >= 70 ? 'warning' : 'critical';
}

export function openIncidents(row: WeeklyServerRow): number {
    return row.alerts_opened_7d - row.alerts_resolved_7d;
}

export function findIssues(row: WeeklyServerRow): Issue[] {
    if (row.lifecycle_status === 'retired') return [];

    const issues: Issue[] = [];
    const add = (level: Level, label: string) => {
        if (level !== 'ok') issues.push({ level, label });
    };
    add(diskLevel(row.latest_disk_pct), diskLevel(row.latest_disk_pct) === 'critical' ? 'Disk kritis' : 'Disk tinggi');
    add(coverageLevel(row.coverage_percent_7d), 'Probe sering gagal');
    add(ramLevel(row.avg_ram_used_pct), 'RAM tinggi');
    // Without disk data there was no SSH snapshot, so nothing is known about fail2ban.
    if (row.latest_disk_pct !== null && row.fail2ban_snapshot !== 'active') {
        add('warning', row.fail2ban_snapshot === 'inactive' ? 'Fail2ban tidak aktif' : 'Fail2ban tidak terdeteksi');
    }
    return issues.sort((a, b) => RANK[b.level] - RANK[a.level]);
}

/** Most severe first, then by the number of issues, open incidents and disk usage. */
export function rankServers(servers: WeeklyServerRow[]): { row: WeeklyServerRow; issues: Issue[] }[] {
    return servers
        .map((row) => ({ row, issues: findIssues(row) }))
        .sort(
            (a, b) =>
                RANK[b.issues[0]?.level ?? 'ok'] - RANK[a.issues[0]?.level ?? 'ok'] ||
                b.issues.length - a.issues.length ||
                openIncidents(b.row) - openIncidents(a.row) ||
                (b.row.latest_disk_pct ?? 0) - (a.row.latest_disk_pct ?? 0) ||
                a.row.label.localeCompare(b.row.label),
        );
}

export function formatNumber(value: number, digits = 0): string {
    return value.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Rounds down, so a week with failed probes never reads as 100%. */
export function formatCoverage(percent: number): string {
    return `${(Math.floor(percent * 10) / 10).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
}
