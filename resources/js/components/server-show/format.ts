import type { TabKey } from './types';

export function formatObservedWib(raw: string | null | undefined): string {
    if (!raw) return 'N/A';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })} WIB`;
}

export function formatUptime(seconds: number | undefined): string {
    if (seconds === undefined || seconds < 0) return 'N/A';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
}

export function isPublicBackupSentinel(tags: string[] | undefined, prefix: string): boolean {
    return Array.isArray(tags) && tags.includes('public') && prefix.endsWith('/.backup_manifest.json');
}

export function formatS3Prefix(prefix: string, isPublicSentinel: boolean): string {
    if (isPublicSentinel) {
        return prefix.slice(0, -'.backup_manifest.json'.length);
    }
    return prefix || '(root)';
}

export function formatPublicBytes(bytes: number): string {
    if (bytes >= 1_000_000_000_000) return `${(bytes / 1_000_000_000_000).toFixed(2)} TB`;
    if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
    if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
    if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
    return `${bytes} B`;
}

export const TAB_DESCRIPTIONS: Record<TabKey, string> = {
    overview:
        'Summary of server health, CPU/RAM/disk gauges, host/network info, SSH & Fail2ban IP overview, and systemd services.',
    resources:
        'Detailed CPU load averages, available vs total memory, uptime, and historical CPU/RAM utilization charts.',
    security:
        'Security posture including Fail2ban jail status & banned IPs, UFW firewall rules, and SSH failed vs accepted source IPs.',
    domains:
        'Per-domain web access & error log summaries (requests, 4xx/5xx, login hits, top errors) from collector snapshots.',
    checks: 'Recent probe execution log showing status, reason codes, duration, sanitized evidence, and observation timestamps.',
    endpoints:
        'HTTP, HTTPS, TLS, and TCP service endpoints attached to this server for availability and port/certificate checks.',
    maintenance: 'Scheduled maintenance windows to mark the host in maintenance mode and suppress non-critical alerts.',
    config: 'Server lifecycle status and SSH collector private key reference (file:// path) used by monitoring workers.',
};
