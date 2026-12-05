import { Link, router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { AreaTrendChart, GaugeRing, LiveRefreshBar } from '../../components/TelemetryCharts';
import AppLayout from '../../layouts/AppLayout';
import type { EndpointItem, MaintenanceWindowItem, ServerItem } from '../../types';

interface ProbeResultItem {
    id: number;
    status: string;
    reason_code: string | null;
    duration_ms: number;
    metrics: {
        uptime_seconds?: number;
        load_avg?: { one: number; five: number; fifteen: number };
        memory?: { total_mb: number; available_mb: number };
        disks?: { mount: string; usage_percent: number; inode_percent: number }[];
        services?: { name: string; active: boolean; sub_state: string }[];
        fail2ban?: {
            active: boolean;
            sshd_jail_active: boolean;
            currently_banned: number;
            total_banned_since_start: number;
            banned_ips?: string[];
        } | null;
        ssh_auth_summary?: {
            failed_recent: number;
            failed_sources?: { ip: string; attempts: number }[];
            accepted_sources: string[];
        } | null;
        firewall?: { active: boolean; default_incoming: string; exposed_db_ports: number[] } | null;
        [key: string]: unknown;
    };
    sanitized_evidence: Record<string, unknown>;
    observed_at: string;
}

interface ServerShowProps {
    server: ServerItem;
    endpoints: EndpointItem[];
    maintenanceWindows: MaintenanceWindowItem[];
    recentProbes: ProbeResultItem[];
    latestSshProbe: ProbeResultItem | null;
    canManage: boolean;
    canManageMaintenance: boolean;
}

type TabKey = 'overview' | 'resources' | 'security' | 'checks' | 'endpoints' | 'maintenance' | 'config';

export default function ServerShow({
    server,
    endpoints,
    maintenanceWindows,
    recentProbes,
    latestSshProbe,
    canManage,
    canManageMaintenance,
}: ServerShowProps) {
    const [tab, setTab] = useState<TabKey>('overview');
    const [probing, setProbing] = useState(false);

    const endpointForm = useForm({
        endpoint_type: 'https',
        host: server.hostname,
        port: 443,
        path: '/',
        enabled: true,
    });

    const maintenanceForm = useForm({
        reason: '',
        starts_at: new Date().toISOString().slice(0, 16) + ':00Z',
        ends_at: new Date(Date.now() + 3600_000).toISOString().slice(0, 16) + ':00Z',
        allow_critical_security_drift: true,
    });

    const updateForm = useForm({
        hostname: server.hostname,
        provider: server.provider,
        environment: server.environment,
        lifecycle_status: server.lifecycle_status,
        timezone: server.timezone,
        owner_team: server.owner_team ?? '',
        collector_type: server.collector_type,
        secret_reference: server.secret_reference ?? '',
        public_domains: server.public_domains,
        tags: server.tags,
    });

    const runProbeNow = () => {
        setProbing(true);
        router.post(
            `/servers/${server.id}/probe`,
            {},
            {
                preserveScroll: true,
                onFinish: () => setProbing(false),
            },
        );
    };

    const submitEndpoint = (e: FormEvent) => {
        e.preventDefault();
        endpointForm.post(`/servers/${server.id}/endpoints`, {
            preserveScroll: true,
            onSuccess: () => endpointForm.reset('path'),
        });
    };

    const submitMaintenance = (e: FormEvent) => {
        e.preventDefault();
        maintenanceForm.post(`/servers/${server.id}/maintenance`, {
            preserveScroll: true,
            onSuccess: () => maintenanceForm.reset('reason'),
        });
    };

    const submitUpdate = (e: FormEvent) => {
        e.preventDefault();
        updateForm.patch(`/servers/${server.id}`, { preserveScroll: true });
    };

    const latestAny = recentProbes[0] ?? null;
    const load = latestSshProbe?.metrics.load_avg;
    const mem = latestSshProbe?.metrics.memory;
    const memUsedMb = mem ? Math.max(0, mem.total_mb - mem.available_mb) : null;
    const memUsedPct = mem && mem.total_mb > 0 ? (memUsedMb! / mem.total_mb) * 100 : null;
    const rootDisk = latestSshProbe?.metrics.disks?.[0] ?? null;
    const services = latestSshProbe?.metrics.services ?? [];
    const fail2ban = latestSshProbe?.metrics.fail2ban ?? null;
    const firewall = latestSshProbe?.metrics.firewall ?? null;
    const sshAuth = latestSshProbe?.metrics.ssh_auth_summary ?? null;

    const sshHistory = [...recentProbes].reverse().filter((p) => p.metrics.load_avg || p.metrics.memory);
    const cpuSeries = sshHistory.map((p) => p.metrics.load_avg?.one).filter((v): v is number => v !== undefined);
    const ramSeries = sshHistory
        .map((p) => {
            const m = p.metrics.memory;
            if (!m || m.total_mb === 0) return null;
            return ((m.total_mb - m.available_mb) / m.total_mb) * 100;
        })
        .filter((v): v is number => v !== null);

    return (
        <AppLayout title={`Server: ${server.label}`}>
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Link
                        href="/servers"
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    >
                        ← Back to Server Inventory
                    </Link>

                    <div className="flex items-center gap-3">
                        <span className="rounded-full border border-slate-300 bg-white px-3 py-1 font-mono text-xs uppercase text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-300">
                            {server.lifecycle_status}
                        </span>
                        {canManage && !server.lifecycle_status.includes('retired') && (
                            <button
                                type="button"
                                onClick={runProbeNow}
                                disabled={probing}
                                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                            >
                                {probing ? 'Running Probe...' : 'Test Connection / Run Probe'}
                            </button>
                        )}
                    </div>
                </div>

                <LiveRefreshBar intervalSeconds={10} label={`Live Node Telemetry (${server.hostname})`} />

                <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                    {(
                        [
                            'overview',
                            'resources',
                            'security',
                            'checks',
                            'endpoints',
                            'maintenance',
                            'config',
                        ] as TabKey[]
                    ).map((key) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setTab(key)}
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition ${
                                tab === key
                                    ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300'
                                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                            }`}
                        >
                            {key}
                        </button>
                    ))}
                </div>

                {tab === 'overview' && (
                    <div className="space-y-6">
                        <div className="grid gap-4 md:grid-cols-4">
                            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="text-xs text-slate-500 dark:text-slate-400">Last Probe Status</div>
                                <div className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                    {latestAny ? latestAny.status.toUpperCase() : 'NO TELEMETRY'}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                                    {latestAny ? `${latestAny.duration_ms} ms` : server.hostname}
                                </div>
                                {latestAny?.reason_code && (
                                    <div className="mt-1 font-mono text-[11px] text-rose-500 dark:text-rose-400">
                                        {latestAny.reason_code}
                                    </div>
                                )}
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                    CPU Load (1m / 5m / 15m)
                                </div>
                                <div className="mt-2 font-mono text-base font-semibold text-slate-900 dark:text-white">
                                    {load ? `${load.one} / ${load.five} / ${load.fifteen}` : 'N/A'}
                                </div>
                                <div className="mt-1 font-mono text-[11px] text-slate-400">
                                    Uptime:{' '}
                                    {latestSshProbe?.metrics.uptime_seconds !== undefined
                                        ? `${Math.floor(latestSshProbe.metrics.uptime_seconds / 3600)}h`
                                        : 'N/A'}
                                </div>
                            </div>

                            <GaugeRing
                                label="Memory Used"
                                percent={memUsedPct}
                                detail={mem ? `${memUsedMb} / ${mem.total_mb} MB` : 'N/A'}
                            />

                            <GaugeRing
                                label="Root Disk (/)"
                                percent={rootDisk ? rootDisk.usage_percent : null}
                                detail={rootDisk ? `Inodes: ${rootDisk.inode_percent}%` : 'N/A'}
                            />
                        </div>

                        <div className="grid gap-6 lg:grid-cols-2">
                            <AreaTrendChart
                                title="CPU Load (1m) Trend"
                                subtitle="Collected by SSH read-only probe"
                                values={cpuSeries}
                                color="emerald"
                            />
                            <AreaTrendChart
                                title="Memory Usage (%) Trend"
                                subtitle="Used RAM percentage over recent checks"
                                values={ramSeries}
                                unit="%"
                                color="sky"
                                maxScale={100}
                            />
                        </div>

                        {services.length > 0 && (
                            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Systemd Services
                                </h2>
                                <div className="mt-3 grid gap-3 sm:grid-cols-2 md:grid-cols-5">
                                    {services.map((svc) => (
                                        <div
                                            key={svc.name}
                                            className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950"
                                        >
                                            <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                                                {svc.name}
                                            </span>
                                            <span
                                                className={`h-2.5 w-2.5 rounded-full ${
                                                    svc.active ? 'bg-emerald-500' : 'bg-rose-500'
                                                }`}
                                                title={svc.sub_state}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}
                    </div>
                )}

                {tab === 'resources' && (
                    <div className="space-y-6">
                        {!latestSshProbe ? (
                            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                                No CPU/RAM telemetry collected yet. Click <strong>Test Connection / Run Probe</strong>{' '}
                                above to collect a snapshot.
                            </div>
                        ) : (
                            <>
                                <div className="grid gap-4 md:grid-cols-3">
                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            CPU Load Average
                                        </div>
                                        <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-white">
                                            {load ? `${load.one} / ${load.five} / ${load.fifteen}` : 'N/A'}
                                        </div>
                                    </div>
                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                            Memory (Available / Total)
                                        </div>
                                        <div className="mt-2 font-mono text-lg font-semibold text-emerald-600 dark:text-emerald-400">
                                            {mem ? `${mem.available_mb} / ${mem.total_mb} MB` : 'N/A'}
                                        </div>
                                    </div>
                                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                        <div className="text-xs text-slate-500 dark:text-slate-400">Uptime</div>
                                        <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-white">
                                            {latestSshProbe.metrics.uptime_seconds !== undefined
                                                ? `${Math.floor(latestSshProbe.metrics.uptime_seconds / 3600)}h`
                                                : 'N/A'}
                                        </div>
                                    </div>
                                </div>

                                <div className="grid gap-6 lg:grid-cols-2">
                                    <AreaTrendChart title="CPU Load (1m) History" values={cpuSeries} color="emerald" />
                                    <AreaTrendChart
                                        title="RAM Usage (%) History"
                                        values={ramSeries}
                                        unit="%"
                                        color="sky"
                                        maxScale={100}
                                    />
                                </div>
                            </>
                        )}
                    </div>
                )}

                {tab === 'security' && (
                    <div className="grid gap-4 md:grid-cols-3">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <div className="text-xs text-slate-500 dark:text-slate-400">Fail2ban Posture</div>
                            {fail2ban ? (
                                <div className="mt-2 space-y-1 font-mono text-xs">
                                    <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                                        {fail2ban.active ? 'ACTIVE' : 'INACTIVE'} (sshd:{' '}
                                        {fail2ban.sshd_jail_active ? 'ok' : 'down'})
                                    </div>
                                    <div className="text-slate-600 dark:text-slate-300">
                                        Currently banned: {fail2ban.currently_banned}
                                    </div>
                                    <div className="text-slate-400">
                                        Total since start: {fail2ban.total_banned_since_start}
                                    </div>
                                    <div className="pt-1 text-slate-600 dark:text-slate-300">
                                        Banned IPs:{' '}
                                        {fail2ban.banned_ips && fail2ban.banned_ips.length > 0
                                            ? fail2ban.banned_ips.join(', ')
                                            : 'None'}
                                    </div>
                                </div>
                            ) : (
                                <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                            )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <div className="text-xs text-slate-500 dark:text-slate-400">UFW Firewall</div>
                            {firewall ? (
                                <div className="mt-2 space-y-1 font-mono text-xs">
                                    <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                                        {firewall.active ? 'ACTIVE' : 'INACTIVE'} (default: {firewall.default_incoming})
                                    </div>
                                    <div className="text-slate-600 dark:text-slate-300">
                                        Exposed DB ports:{' '}
                                        {firewall.exposed_db_ports.length === 0
                                            ? 'None'
                                            : firewall.exposed_db_ports.join(', ')}
                                    </div>
                                </div>
                            ) : (
                                <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                            )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <div className="text-xs text-slate-500 dark:text-slate-400">SSH Auth Summary (Recent)</div>
                            {sshAuth ? (
                                <div className="mt-2 space-y-1 font-mono text-xs">
                                    <div className="text-sm font-semibold text-amber-600 dark:text-amber-300">
                                        Failed attempts: {sshAuth.failed_recent}
                                    </div>
                                    <div className="text-slate-600 dark:text-slate-300">
                                        Attacker IPs:{' '}
                                        {sshAuth.failed_sources && sshAuth.failed_sources.length > 0
                                            ? sshAuth.failed_sources
                                                  .map((s) => `${s.ip} (${s.attempts}x)`)
                                                  .join(', ')
                                            : 'None'}
                                    </div>
                                    <div className="text-slate-500 dark:text-slate-400">
                                        Accepted IPs:{' '}
                                        {sshAuth.accepted_sources.length > 0
                                            ? sshAuth.accepted_sources.join(', ')
                                            : 'None'}
                                    </div>
                                </div>
                            ) : (
                                <div className="mt-2 text-xs text-slate-400">Unavailable</div>
                            )}
                        </div>
                    </div>
                )}

                {tab === 'checks' && (
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="px-5 py-3">Status</th>
                                    <th className="px-5 py-3">Reason</th>
                                    <th className="px-5 py-3">Duration</th>
                                    <th className="px-5 py-3">Evidence</th>
                                    <th className="px-5 py-3">Observed At</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {recentProbes.length === 0 ? (
                                    <tr>
                                        <td
                                            colSpan={5}
                                            className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                        >
                                            No probe results yet.
                                        </td>
                                    </tr>
                                ) : (
                                    recentProbes.map((probe) => (
                                        <tr key={probe.id}>
                                            <td className="px-5 py-3 font-mono text-xs font-semibold uppercase text-slate-900 dark:text-white">
                                                {probe.status}
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-rose-500 dark:text-rose-400">
                                                {probe.reason_code ?? '—'}
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                {probe.duration_ms} ms
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                {JSON.stringify(probe.sanitized_evidence)}
                                            </td>
                                            <td className="px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                {probe.observed_at}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                )}

                {tab === 'endpoints' && (
                    <div className="space-y-6">
                        {canManage && (
                            <form
                                onSubmit={submitEndpoint}
                                className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-5"
                            >
                                <select
                                    value={endpointForm.data.endpoint_type}
                                    onChange={(e) => endpointForm.setData('endpoint_type', e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                >
                                    <option value="https">https</option>
                                    <option value="http">http</option>
                                    <option value="tls">tls</option>
                                    <option value="tcp">tcp</option>
                                </select>
                                <input
                                    type="text"
                                    required
                                    value={endpointForm.data.host}
                                    onChange={(e) => endpointForm.setData('host', e.target.value)}
                                    placeholder="example.com"
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="number"
                                    required
                                    value={endpointForm.data.port}
                                    onChange={(e) => endpointForm.setData('port', Number(e.target.value))}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="text"
                                    value={endpointForm.data.path}
                                    onChange={(e) => endpointForm.setData('path', e.target.value)}
                                    placeholder="/health"
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <button
                                    type="submit"
                                    disabled={endpointForm.processing}
                                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
                                >
                                    Add Endpoint
                                </button>
                            </form>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            {endpoints.length === 0 ? (
                                <p className="text-sm text-slate-500 dark:text-slate-400">No endpoints configured.</p>
                            ) : (
                                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                                    {endpoints.map((ep) => (
                                        <li key={ep.id} className="flex items-center justify-between py-2.5 text-sm">
                                            <span className="font-mono text-slate-900 dark:text-white">
                                                {ep.endpoint_type}://{ep.host}:{ep.port}
                                                {ep.path ?? ''}
                                            </span>
                                            <span className="text-xs text-emerald-500 dark:text-emerald-400">
                                                {ep.enabled ? 'Enabled' : 'Disabled'}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>
                )}

                {tab === 'maintenance' && (
                    <div className="space-y-6">
                        {canManageMaintenance && (
                            <form
                                onSubmit={submitMaintenance}
                                className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-3"
                            >
                                <input
                                    type="text"
                                    required
                                    value={maintenanceForm.data.reason}
                                    onChange={(e) => maintenanceForm.setData('reason', e.target.value)}
                                    placeholder="Maintenance reason (required)"
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="text"
                                    required
                                    value={maintenanceForm.data.starts_at}
                                    onChange={(e) => maintenanceForm.setData('starts_at', e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <input
                                    type="text"
                                    required
                                    value={maintenanceForm.data.ends_at}
                                    onChange={(e) => maintenanceForm.setData('ends_at', e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <div className="md:col-span-3 flex justify-end">
                                    <button
                                        type="submit"
                                        disabled={maintenanceForm.processing}
                                        className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500"
                                    >
                                        Schedule Maintenance
                                    </button>
                                </div>
                            </form>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            {maintenanceWindows.length === 0 ? (
                                <p className="text-sm text-slate-500 dark:text-slate-400">
                                    No maintenance windows recorded.
                                </p>
                            ) : (
                                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                                    {maintenanceWindows.map((win) => (
                                        <li key={win.id} className="py-3 text-sm">
                                            <div className="font-medium text-slate-900 dark:text-white">
                                                {win.reason}
                                            </div>
                                            <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                {win.starts_at} → {win.ends_at}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>
                )}

                {tab === 'config' && (
                    <form
                        onSubmit={submitUpdate}
                        className="grid gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none md:grid-cols-2"
                    >
                        <div>
                            <label className="block text-xs text-slate-500 dark:text-slate-400">Lifecycle Status</label>
                            <select
                                disabled={!canManage}
                                value={updateForm.data.lifecycle_status}
                                onChange={(e) =>
                                    updateForm.setData(
                                        'lifecycle_status',
                                        e.target.value as ServerItem['lifecycle_status'],
                                    )
                                }
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            >
                                <option value="active">active</option>
                                <option value="maintenance">maintenance</option>
                                <option value="retired">retired</option>
                                <option value="unknown">unknown</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs text-slate-500 dark:text-slate-400">
                                Secret Reference (must use file://)
                            </label>
                            <input
                                type="text"
                                disabled={!canManage}
                                value={updateForm.data.secret_reference}
                                placeholder="file:///Users/syahrizaldev/.ssh/hermes_sentinel_ed25519"
                                onChange={(e) => updateForm.setData('secret_reference', e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            {updateForm.errors.secret_reference && (
                                <p className="mt-1 text-xs text-rose-500 dark:text-rose-400">
                                    {updateForm.errors.secret_reference}
                                </p>
                            )}
                        </div>
                        {canManage && (
                            <div className="md:col-span-2 flex justify-end">
                                <button
                                    type="submit"
                                    disabled={updateForm.processing}
                                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
                                >
                                    Save Configuration
                                </button>
                            </div>
                        )}
                    </form>
                )}
            </div>
        </AppLayout>
    );
}
