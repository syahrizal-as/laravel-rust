import { defaultS3Config } from '../S3ConfigFields';
import type { AlertItem, ServerItem } from '../../types';
import { formatS3Prefix, isPublicBackupSentinel } from './format';
import type { ProbeResultItem } from './types';

export type ServerTelemetry = ReturnType<typeof deriveServerTelemetry>;

export function deriveServerTelemetry(
    server: ServerItem,
    recentProbes: ProbeResultItem[],
    latestSshProbe: ProbeResultItem | null,
    openAlerts: AlertItem[],
) {
    const latestAny = recentProbes[0] ?? null;
    const isS3Server = server.collector_type === 's3';
    const latestS3Probe = recentProbes.find((p) => typeof p.metrics?.bucket === 'string') ?? null;
    const s3Cfg = defaultS3Config(server.s3_config);
    const isPublicS3Sentinel = isPublicBackupSentinel(server.tags, s3Cfg.prefix);
    const displayS3Prefix = formatS3Prefix(s3Cfg.prefix, isPublicS3Sentinel);
    const hasPublicManifestMetrics = typeof latestS3Probe?.metrics.manifest_key === 'string';
    const load = latestSshProbe?.metrics.load_avg;
    const mem = latestSshProbe?.metrics.memory;
    const memUsedMb = mem ? Math.max(0, mem.total_mb - mem.available_mb) : null;
    const memUsedPct = mem && mem.total_mb > 0 ? (memUsedMb! / mem.total_mb) * 100 : null;
    const memAvailPct = mem && mem.total_mb > 0 ? (mem.available_mb / mem.total_mb) * 100 : null;
    const cpuLoadPct = load ? Math.min(load.one * 25, 100) : null;
    const rootDisk = latestSshProbe?.metrics.disks?.[0] ?? null;
    const services = latestSshProbe?.metrics.services ?? [];
    const fail2ban = latestSshProbe?.metrics.fail2ban ?? null;
    const firewall = latestSshProbe?.metrics.firewall ?? null;
    const sshAuth = latestSshProbe?.metrics.ssh_auth_summary ?? null;
    const discoveredDomains = latestSshProbe?.metrics.domains ?? [];
    const topProcesses = latestSshProbe?.metrics.top_processes ?? [];
    const dbProcesses = latestSshProbe?.metrics.db_processes ?? [];

    const criticalReasons: string[] = [];
    const warningReasons: string[] = [];

    if (latestAny && latestAny.status !== 'success') {
        criticalReasons.push(
            `Last probe ${latestAny.status.toUpperCase()} (${latestAny.reason_code ?? 'check failed'})`,
        );
    }
    for (const alert of openAlerts) {
        if (alert.severity === 'critical') {
            criticalReasons.push(`Alert: ${alert.title}`);
        } else {
            warningReasons.push(`Alert: ${alert.title}`);
        }
    }
    for (const svc of services) {
        if (!svc.active) {
            criticalReasons.push(`Service ${svc.name} is ${svc.sub_state}`);
        }
    }
    if (memUsedPct !== null) {
        if (memUsedPct >= 90) criticalReasons.push(`RAM critical (${memUsedPct.toFixed(1)}% used)`);
        else if (memUsedPct >= 75) warningReasons.push(`RAM elevated (${memUsedPct.toFixed(1)}% used)`);
    }
    if (rootDisk) {
        if (rootDisk.usage_percent >= 90) criticalReasons.push(`Root disk critical (${rootDisk.usage_percent}% used)`);
        else if (rootDisk.usage_percent >= 75)
            warningReasons.push(`Root disk elevated (${rootDisk.usage_percent}% used)`);
    }
    if (fail2ban && !fail2ban.active) {
        warningReasons.push('Fail2ban service is inactive');
    }
    if (firewall && !firewall.active) {
        warningReasons.push('UFW firewall is inactive');
    }
    if (firewall && firewall.exposed_db_ports.length > 0) {
        criticalReasons.push(`Database port(s) exposed: ${firewall.exposed_db_ports.join(', ')}`);
    }
    if (sshAuth && sshAuth.failed_recent >= 25) {
        warningReasons.push(`High recent SSH failed attempts (${sshAuth.failed_recent})`);
    }

    const verdict =
        server.lifecycle_status === 'maintenance'
            ? {
                  label: 'MAINTENANCE',
                  title: 'Server dalam mode maintenance',
                  style: 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-200',
                  badge: 'bg-sky-500/20 text-sky-700 dark:text-sky-300',
                  reasons: ['Notifikasi alert non-kritis ditekan selama maintenance.'],
              }
            : !latestAny
              ? {
                    label: 'NO TELEMETRY',
                    title: 'Belum ada data probe',
                    style: 'border-slate-300 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300',
                    badge: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
                    reasons: ['Klik "Test Connection / Run Probe" untuk mengambil snapshot pertama.'],
                }
              : criticalReasons.length > 0
                ? {
                      label: 'ACTION REQUIRED',
                      title: 'Perlu Tindakan Segera',
                      style: 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200',
                      badge: 'bg-rose-500/20 text-rose-700 dark:text-rose-300',
                      reasons: [...criticalReasons, ...warningReasons],
                  }
                : warningReasons.length > 0
                  ? {
                        label: 'WARNING',
                        title: 'Perlu Perhatian',
                        style: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
                        badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
                        reasons: warningReasons,
                    }
                  : {
                        label: 'HEALTHY',
                        title: 'Server Sehat & Normal',
                        style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
                        badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
                        reasons: ['Semua probe sukses, resource normal, tidak ada alert terbuka.'],
                    };

    const sshHistory = [...recentProbes].reverse().filter((p) => p.metrics.load_avg || p.metrics.memory);
    const cpuPoints = sshHistory.filter((p) => p.metrics.load_avg?.one !== undefined);
    const cpuSeries = cpuPoints.map((p) => p.metrics.load_avg!.one);
    const cpuLabels = cpuPoints.map((p) => p.observed_at);

    const ramPoints = sshHistory.filter((p) => p.metrics.memory && p.metrics.memory.total_mb > 0);
    const ramSeries = ramPoints.map(
        (p) => ((p.metrics.memory!.total_mb - p.metrics.memory!.available_mb) / p.metrics.memory!.total_mb) * 100,
    );
    const ramLabels = ramPoints.map((p) => p.observed_at);

    const failedAttemptPoints = sshHistory.filter((p) => p.metrics.ssh_auth_summary?.failed_recent !== undefined);
    const failedAttemptsSeries = failedAttemptPoints.map((p) => p.metrics.ssh_auth_summary!.failed_recent);
    const failedAttemptsLabels = failedAttemptPoints.map((p) => p.observed_at);

    const bannedIpPoints = sshHistory.filter((p) => p.metrics.fail2ban?.currently_banned !== undefined);
    const bannedIpsSeries = bannedIpPoints.map((p) => p.metrics.fail2ban!.currently_banned);
    const bannedIpsLabels = bannedIpPoints.map((p) => p.observed_at);
    const securityTimeline = recentProbes.filter(
        (p) => p.metrics.ssh_auth_summary !== undefined || p.metrics.fail2ban !== undefined,
    );

    return {
        latestAny,
        isS3Server,
        latestS3Probe,
        s3Cfg,
        isPublicS3Sentinel,
        displayS3Prefix,
        hasPublicManifestMetrics,
        load,
        mem,
        memUsedMb,
        memUsedPct,
        memAvailPct,
        cpuLoadPct,
        rootDisk,
        services,
        fail2ban,
        firewall,
        sshAuth,
        discoveredDomains,
        topProcesses,
        dbProcesses,
        verdict,
        cpuSeries,
        cpuLabels,
        ramSeries,
        ramLabels,
        failedAttemptsSeries,
        failedAttemptsLabels,
        bannedIpsSeries,
        bannedIpsLabels,
        securityTimeline,
    };
}
