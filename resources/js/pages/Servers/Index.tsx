import { Link, router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { defaultS3Config, S3ConfigFields } from '../../components/S3ConfigFields';
import TablePagination, { usePagination } from '../../components/TablePagination';
import AppLayout from '../../layouts/AppLayout';
import type { S3Config, ServerItem } from '../../types';

interface ServersIndexProps {
    servers: ServerItem[];
    filters: {
        lifecycle?: string | null;
        q?: string | null;
        collector_type?: string | null;
    };
    canManage: boolean;
}

const LIFECYCLE_STYLES: Record<string, string> = {
    active: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    maintenance: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    retired: 'bg-slate-700/40 text-slate-500 dark:text-slate-400 border-slate-600/40',
    unknown: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export default function ServersIndex({ servers, filters, canManage }: ServersIndexProps) {
    const [showCreate, setShowCreate] = useState(false);
    const [search, setSearch] = useState(filters.q ?? '');
    const [lifecycle, setLifecycle] = useState(filters.lifecycle ?? '');
    const [collectorType, setCollectorType] = useState(filters.collector_type ?? '');
    const pagination = usePagination(servers, 15);

    const { data, setData, post, processing, errors, reset, transform } = useForm({
        label: '',
        hostname: '',
        provider: 'sumopod',
        environment: 'production',
        lifecycle_status: 'active',
        timezone: 'Asia/Jakarta',
        owner_team: '',
        collector_type: 'http_only',
        secret_reference: '',
        ssh_port: '',
        ssh_user: '',
        s3_config: defaultS3Config() as S3Config,
        public_domains: [] as string[],
        tags: ['pilot'],
    });

    const applyFilter = (e: FormEvent) => {
        e.preventDefault();
        pagination.setPage(1);
        router.get(
            '/servers',
            {
                q: search || undefined,
                lifecycle: lifecycle || undefined,
                collector_type: collectorType || undefined,
            },
            { preserveState: true },
        );
    };

    const submitCreate = (e: FormEvent) => {
        e.preventDefault();
        transform((formData) => ({
            ...formData,
            s3_config: formData.collector_type === 's3' ? formData.s3_config : undefined,
            ssh_port:
                formData.collector_type === 'ssh' && formData.ssh_port.trim() !== ''
                    ? Number(formData.ssh_port)
                    : undefined,
            ssh_user:
                formData.collector_type === 'ssh' && formData.ssh_user.trim() !== ''
                    ? formData.ssh_user.trim()
                    : undefined,
        }));
        post('/servers', {
            onSuccess: () => {
                reset();
                setShowCreate(false);
            },
        });
    };

    return (
        <AppLayout title="Server Inventory">
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <form onSubmit={applyFilter} className="flex flex-wrap items-center gap-3">
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search label or host..."
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                        />
                        <select
                            value={lifecycle}
                            onChange={(e) => setLifecycle(e.target.value)}
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-sky-500 focus:outline-none"
                        >
                            <option value="">All lifecycles</option>
                            <option value="active">Active</option>
                            <option value="maintenance">Maintenance</option>
                            <option value="retired">Retired</option>
                            <option value="unknown">Unknown</option>
                        </select>
                        <select
                            value={collectorType}
                            onChange={(e) => setCollectorType(e.target.value)}
                            aria-label="Collector type"
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-sky-500 focus:outline-none"
                        >
                            <option value="">All collectors</option>
                            <option value="ssh">SSH</option>
                            <option value="s3">S3</option>
                            <option value="http_only">HTTP only</option>
                        </select>
                        <button
                            type="submit"
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                        >
                            Filter
                        </button>
                    </form>

                    {canManage && (
                        <button
                            type="button"
                            onClick={() => setShowCreate((prev) => !prev)}
                            className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-600"
                        >
                            {showCreate ? 'Cancel' : '+ Register Server'}
                        </button>
                    )}
                </div>

                {showCreate && canManage && (
                    <form
                        onSubmit={submitCreate}
                        className="grid gap-4 rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/80 dark:shadow-none p-6 md:grid-cols-3"
                    >
                        <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Label (unique)
                            </label>
                            <input
                                type="text"
                                required
                                value={data.label}
                                onChange={(e) => setData('label', e.target.value)}
                                placeholder="Prod Node A"
                                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            />
                            {errors.label && <p className="mt-1 text-xs text-rose-400">{errors.label}</p>}
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Hostname / IP
                            </label>
                            <input
                                type="text"
                                required
                                value={data.hostname}
                                onChange={(e) => setData('hostname', e.target.value)}
                                placeholder="103.x.x.x"
                                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            />
                            {errors.hostname && <p className="mt-1 text-xs text-rose-400">{errors.hostname}</p>}
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Provider
                            </label>
                            <input
                                type="text"
                                required
                                value={data.provider}
                                onChange={(e) => setData('provider', e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            />
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Environment
                            </label>
                            <select
                                value={data.environment}
                                onChange={(e) => setData('environment', e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            >
                                <option value="production">production</option>
                                <option value="staging">staging</option>
                                <option value="development">development</option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Collector Method
                            </label>
                            <select
                                value={data.collector_type}
                                onChange={(e) => setData('collector_type', e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            >
                                <option value="http_only">http_only (cek HTTP/TLS saja)</option>
                                <option value="ssh">ssh (read-only allowlist, butuh key)</option>
                                <option value="s3">s3 (object storage)</option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Secret Reference
                                {data.collector_type !== 'http_only' && <span className="text-rose-500"> *</span>}
                            </label>
                            <input
                                type="text"
                                value={data.secret_reference}
                                onChange={(e) => setData('secret_reference', e.target.value)}
                                placeholder={
                                    data.collector_type === 's3'
                                        ? 'file:///etc/jagaserver/secrets/idcloud-serverekauto.json'
                                        : 'file:///run/secrets/sentinel-key'
                                }
                                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                            />
                            {errors.secret_reference && (
                                <p className="mt-1 text-xs text-rose-400">{errors.secret_reference}</p>
                            )}
                        </div>

                        {data.collector_type === 'ssh' && (
                            <>
                                <div>
                                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                        SSH Port
                                    </label>
                                    <input
                                        type="number"
                                        min={1}
                                        max={65535}
                                        value={data.ssh_port}
                                        onChange={(e) => setData('ssh_port', e.target.value)}
                                        placeholder="22"
                                        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                                    />
                                    {errors.ssh_port && <p className="mt-1 text-xs text-rose-400">{errors.ssh_port}</p>}
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                        SSH User
                                    </label>
                                    <input
                                        type="text"
                                        value={data.ssh_user}
                                        onChange={(e) => setData('ssh_user', e.target.value)}
                                        placeholder="sentinel_ro"
                                        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                                    />
                                    {errors.ssh_user && <p className="mt-1 text-xs text-rose-400">{errors.ssh_user}</p>}
                                </div>
                            </>
                        )}

                        {data.collector_type === 's3' && (
                            <S3ConfigFields
                                value={data.s3_config}
                                onChange={(next) => setData('s3_config', next)}
                                error={(errors as Record<string, string | undefined>).s3_config}
                            />
                        )}

                        <div className="md:col-span-3 flex justify-end">
                            <button
                                type="submit"
                                disabled={processing}
                                className="rounded-lg bg-sky-500 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
                            >
                                {processing ? 'Saving...' : 'Save Server'}
                            </button>
                        </div>
                    </form>
                )}

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                <th className="px-5 py-3">Label</th>
                                <th className="px-5 py-3">Host</th>
                                <th className="px-5 py-3">Provider / Env</th>
                                <th className="px-5 py-3">Collector</th>
                                <th className="px-5 py-3">Lifecycle</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                            {servers.length === 0 ? (
                                <tr>
                                    <td
                                        colSpan={5}
                                        className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                                    >
                                        No servers registered yet.
                                    </td>
                                </tr>
                            ) : (
                                pagination.paginatedItems.map((srv) => (
                                    <tr key={srv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                        <td className="px-5 py-3.5 font-medium text-slate-900 dark:text-white">
                                            <Link
                                                href={`/servers/${srv.id}`}
                                                className="hover:text-sky-600 dark:hover:text-sky-300"
                                            >
                                                {srv.label}
                                            </Link>
                                        </td>
                                        <td className="px-5 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                                            {srv.hostname}
                                        </td>
                                        <td className="px-5 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                                            {srv.provider} · {srv.environment}
                                        </td>
                                        <td className="px-5 py-3.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                                            {srv.collector_type}
                                        </td>
                                        <td className="px-5 py-3.5">
                                            <span
                                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium uppercase ${
                                                    LIFECYCLE_STYLES[srv.lifecycle_status] ?? LIFECYCLE_STYLES.unknown
                                                }`}
                                            >
                                                {srv.lifecycle_status}
                                            </span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                    <TablePagination
                        total={servers.length}
                        page={pagination.page}
                        pageSize={pagination.pageSize}
                        onPageChange={pagination.setPage}
                        onPageSizeChange={pagination.setPageSize}
                    />
                </div>
            </div>
        </AppLayout>
    );
}
