import { Link, router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import type { IpGeoMap } from '../../components/IpGeoBadge';
import { defaultS3Config } from '../../components/S3ConfigFields';
import { ChecksTab } from '../../components/server-show/ChecksTab';
import { ConfigTab } from '../../components/server-show/ConfigTab';
import { DomainsTab } from '../../components/server-show/DomainsTab';
import { EndpointsTab } from '../../components/server-show/EndpointsTab';
import { TAB_DESCRIPTIONS } from '../../components/server-show/format';
import { MaintenanceTab } from '../../components/server-show/MaintenanceTab';
import { OverviewTab } from '../../components/server-show/OverviewTab';
import { ResourcesTab } from '../../components/server-show/ResourcesTab';
import { SecurityTab } from '../../components/server-show/SecurityTab';
import { deriveServerTelemetry } from '../../components/server-show/telemetry';
import type {
    DeleteServerFormData,
    DomainCardSummary,
    EndpointFormData,
    IngestTokenSummary,
    MaintenanceFormData,
    ProbeResultItem,
    ServerUpdateFormData,
    TabKey,
} from '../../components/server-show/types';
import { LiveRefreshBar } from '../../components/TelemetryCharts';
import AppLayout from '../../layouts/AppLayout';
import type { AlertItem, EndpointItem, MaintenanceWindowItem, S3Config, ServerItem, ServerPortItem } from '../../types';

interface ServerShowProps {
    server: ServerItem;
    endpoints: EndpointItem[];
    serverPorts?: ServerPortItem[];
    maintenanceWindows: MaintenanceWindowItem[];
    recentProbes: ProbeResultItem[];
    latestSshProbe: ProbeResultItem | null;
    openAlerts?: AlertItem[];
    domainSummaries?: DomainCardSummary[];
    ingestTokens?: IngestTokenSummary[];
    sshPort?: number;
    sshUser?: string;
    ipGeo?: IpGeoMap;
    canManage: boolean;
    canManageMaintenance: boolean;
}

export default function ServerShow({
    server,
    endpoints,
    serverPorts = [],
    maintenanceWindows,
    recentProbes,
    latestSshProbe,
    openAlerts = [],
    domainSummaries = [],
    ingestTokens = [],
    sshPort = 22,
    sshUser = 'sentinel_ro',
    ipGeo = {},
    canManage,
    canManageMaintenance,
}: ServerShowProps) {
    const [tab, setTab] = useState<TabKey>('overview');
    const [tokenName, setTokenName] = useState('');
    const [creatingToken, setCreatingToken] = useState(false);
    const [probing, setProbing] = useState(false);
    const [showDelete, setShowDelete] = useState(false);

    const deleteForm = useForm<DeleteServerFormData>({ confirm_label: '' });

    const endpointForm = useForm<EndpointFormData>({
        endpoint_type: 'https',
        host: server.hostname,
        port: 443,
        path: '/',
        enabled: true,
    });

    const maintenanceForm = useForm<MaintenanceFormData>({
        reason: '',
        starts_at: new Date().toISOString().slice(0, 16) + ':00Z',
        ends_at: new Date(Date.now() + 3600_000).toISOString().slice(0, 16) + ':00Z',
        allow_critical_security_drift: true,
    });

    const updateForm = useForm<ServerUpdateFormData>({
        label: server.label,
        hostname: server.hostname,
        provider: server.provider,
        environment: server.environment,
        lifecycle_status: server.lifecycle_status,
        timezone: server.timezone,
        owner_team: server.owner_team ?? '',
        collector_type: server.collector_type,
        secret_reference: server.secret_reference ?? '',
        s3_config: defaultS3Config(server.s3_config) as S3Config,
        ssh_port: String(sshPort),
        ssh_user: sshUser,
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

    const toggleEndpoint = (endpointId: number) => {
        router.patch(`/servers/${server.id}/endpoints/${endpointId}/toggle`, {}, { preserveScroll: true });
    };

    const deleteEndpoint = (endpointId: number) => {
        router.delete(`/servers/${server.id}/endpoints/${endpointId}`, { preserveScroll: true });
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
        updateForm.transform((formData) => ({
            ...formData,
            s3_config: formData.collector_type === 's3' ? formData.s3_config : undefined,
            ssh_port:
                formData.collector_type === 'ssh' && formData.ssh_port.trim() !== ''
                    ? Number(formData.ssh_port)
                    : undefined,
            ssh_user: formData.collector_type === 'ssh' ? formData.ssh_user.trim() : undefined,
        }));
        updateForm.patch(`/servers/${server.id}`, { preserveScroll: true });
    };

    const submitDelete = (e: FormEvent) => {
        e.preventDefault();
        deleteForm.delete(`/servers/${server.id}`);
    };

    const telemetry = deriveServerTelemetry(server, recentProbes, latestSshProbe, openAlerts);
    const { isS3Server, verdict } = telemetry;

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
                                className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                            >
                                {probing ? 'Running Probe...' : 'Test Connection / Run Probe'}
                            </button>
                        )}
                    </div>
                </div>

                <LiveRefreshBar intervalSeconds={10} label={`Live Node Telemetry (${server.hostname})`} />

                <div className={`rounded-xl border px-5 py-4 ${verdict.style}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                            <span
                                className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${verdict.badge}`}
                            >
                                {verdict.label}
                            </span>
                            <span className="text-sm font-semibold">{verdict.title}</span>
                        </div>
                        {openAlerts.length > 0 && (
                            <Link
                                href={`/alerts/${openAlerts[0].id}`}
                                className="font-mono text-xs font-semibold underline"
                            >
                                {openAlerts.length} open alert(s) →
                            </Link>
                        )}
                    </div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs opacity-90">
                        {verdict.reasons.map((reason, idx) => (
                            <li key={idx}>{reason}</li>
                        ))}
                    </ul>
                </div>

                <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                    {(
                        [
                            'overview',
                            'resources',
                            'security',
                            'domains',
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
                            title={TAB_DESCRIPTIONS[key]}
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition ${
                                tab === key
                                    ? 'bg-sky-500/15 text-sky-700 ring-1 ring-sky-500/30 dark:text-sky-300'
                                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                            }`}
                        >
                            {key}
                        </button>
                    ))}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/traffic`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Traffic →
                        </Link>
                    )}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/attacks`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Attacks →
                        </Link>
                    )}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/ops`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Ops Git →
                        </Link>
                    )}
                    {!isS3Server && (
                        <Link
                            href={`/servers/${server.id}/transfers`}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            Pindah ke GDrive →
                        </Link>
                    )}
                </div>

                <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                    <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">{tab}:</span>{' '}
                    {TAB_DESCRIPTIONS[tab]}
                </p>

                {tab === 'overview' && (
                    <OverviewTab
                        telemetry={telemetry}
                        server={server}
                        serverPorts={serverPorts}
                        sshPort={sshPort}
                        ipGeo={ipGeo}
                        latestSshProbe={latestSshProbe}
                        setTab={setTab}
                    />
                )}

                {tab === 'resources' && <ResourcesTab telemetry={telemetry} latestSshProbe={latestSshProbe} />}

                {tab === 'security' && <SecurityTab telemetry={telemetry} ipGeo={ipGeo} />}

                {tab === 'domains' && (
                    <DomainsTab
                        server={server}
                        domainSummaries={domainSummaries}
                        ingestTokens={ingestTokens}
                        canManage={canManage}
                        tokenName={tokenName}
                        setTokenName={setTokenName}
                        creatingToken={creatingToken}
                        setCreatingToken={setCreatingToken}
                    />
                )}

                {tab === 'checks' && <ChecksTab recentProbes={recentProbes} />}

                {tab === 'endpoints' && (
                    <EndpointsTab
                        endpoints={endpoints}
                        canManage={canManage}
                        endpointForm={endpointForm}
                        submitEndpoint={submitEndpoint}
                        toggleEndpoint={toggleEndpoint}
                        deleteEndpoint={deleteEndpoint}
                    />
                )}

                {tab === 'maintenance' && (
                    <MaintenanceTab
                        maintenanceWindows={maintenanceWindows}
                        canManageMaintenance={canManageMaintenance}
                        maintenanceForm={maintenanceForm}
                        submitMaintenance={submitMaintenance}
                    />
                )}

                {tab === 'config' && (
                    <ConfigTab
                        server={server}
                        canManage={canManage}
                        updateForm={updateForm}
                        submitUpdate={submitUpdate}
                        deleteForm={deleteForm}
                        submitDelete={submitDelete}
                        showDelete={showDelete}
                        setShowDelete={setShowDelete}
                    />
                )}
            </div>
        </AppLayout>
    );
}
