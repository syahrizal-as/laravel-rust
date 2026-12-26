import { router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import AccessFirewallPanel, { type AccessFirewallData } from '../../components/AccessFirewallPanel';
import TablePagination, { usePagination } from '../../components/TablePagination';
import AppLayout from '../../layouts/AppLayout';
import type { NavMenuItem } from '../../types';

interface UserItem {
    id: number;
    name: string;
    email: string;
    status: string;
    roles: string[];
    workspace_server_ids: number[];
    last_login_at: string | null;
    created_at: string;
}

interface WorkspaceServerOption {
    id: number;
    label: string;
    hostname: string;
    lifecycle_status: string;
}

interface RoleItem {
    id: number;
    name: string;
    description: string | null;
    permissions: string[];
}

interface PermissionItem {
    id: number;
    name: string;
    description: string | null;
}

interface TelegramStatus {
    token_configured: boolean;
    token_masked: string | null;
    chat_id_configured: boolean;
    chat_id: string;
}

interface ScheduleEntry {
    command: string;
    cadence: string;
    description: string;
    scope: string;
}

interface MonitoringRunItem {
    id: number;
    trigger: string;
    status: string;
    expected_jobs: number;
    completed_jobs: number;
    started_at: string;
}

interface AccessControlProps {
    users: UserItem[];
    servers: WorkspaceServerOption[];
    currentUserId: number;
    roles: RoleItem[];
    permissions: PermissionItem[];
    menus: NavMenuItem[];
    telegramStatus: TelegramStatus;
    schedules: ScheduleEntry[];
    recentRuns: MonitoringRunItem[];
    accessData: AccessFirewallData;
}

function formatWib(raw: string | null | undefined): string {
    if (!raw) return 'Never';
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

export default function AccessControlIndex({
    users,
    servers,
    currentUserId,
    roles,
    permissions,
    menus,
    telegramStatus,
    schedules,
    recentRuns,
    accessData,
}: AccessControlProps) {
    const [activeTab, setActiveTab] = useState<'firewall' | 'rbac'>('firewall');
    const [showCreate, setShowCreate] = useState(false);
    const [editingUser, setEditingUser] = useState<UserItem | null>(null);
    const [testingTelegram, setTestingTelegram] = useState(false);
    const [telegramMsg, setTelegramMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [showBotToken, setShowBotToken] = useState(false);
    const [dispatchingAll, setDispatchingAll] = useState(false);
    const [showRoleForm, setShowRoleForm] = useState(false);
    const [editingRole, setEditingRole] = useState<RoleItem | null>(null);
    const [showPermForm, setShowPermForm] = useState(false);
    const [editingPerm, setEditingPerm] = useState<PermissionItem | null>(null);
    const [showMenuForm, setShowMenuForm] = useState(false);
    const [editingMenu, setEditingMenu] = useState<NavMenuItem | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<{
        type: 'role' | 'permission' | 'menu';
        id: number;
        label: string;
    } | null>(null);
    const [deleting, setDeleting] = useState(false);

    const usersPagination = usePagination(users, 10);
    const permissionsPagination = usePagination(permissions, 10);
    const menusPagination = usePagination(menus, 10);

    const executeDelete = () => {
        if (!deleteTarget || deleting) return;
        setDeleting(true);
        const endpoint =
            deleteTarget.type === 'role'
                ? `/access-control/roles/${deleteTarget.id}`
                : deleteTarget.type === 'permission'
                  ? `/access-control/permissions/${deleteTarget.id}`
                  : `/access-control/menus/${deleteTarget.id}`;

        router.delete(endpoint, {
            preserveScroll: true,
            onFinish: () => {
                setDeleting(false);
                setDeleteTarget(null);
            },
        });
    };

    const roleForm = useForm({ name: '', description: '' });
    const permForm = useForm({ name: '', description: '' });
    const menuForm = useForm({
        title: '',
        route_name: '',
        href: '',
        icon: 'shield-check',
        permission_name: '',
        sort_order: 55,
        is_active: true,
    });

    const telegramForm = useForm({
        bot_token: '',
        chat_id: telegramStatus.chat_id ?? '',
    });

    const submitTelegram = (e: FormEvent) => {
        e.preventDefault();
        setTelegramMsg(null);
        telegramForm.post('/access-control/telegram', {
            preserveScroll: true,
            onSuccess: () => {
                telegramForm.reset('bot_token');
                setTelegramMsg({ ok: true, text: '✓ Pengaturan Telegram berhasil disimpan.' });
            },
        });
    };

    const createForm = useForm({
        name: '',
        email: '',
        password: '',
        role: roles[0]?.name ?? 'operator',
        status: 'active',
        server_ids: [] as number[],
    });

    const editForm = useForm({
        name: '',
        email: '',
        password: '',
        role: 'operator',
        status: 'active',
        server_ids: [] as number[],
    });

    const toggleServerSelection = (current: number[], serverId: number): number[] =>
        current.includes(serverId) ? current.filter((id) => id !== serverId) : [...current, serverId];

    const submitCreate = (e: FormEvent) => {
        e.preventDefault();
        createForm.post('/access-control/users', {
            preserveScroll: true,
            onSuccess: () => {
                createForm.reset('name', 'email', 'password', 'server_ids');
                setShowCreate(false);
            },
        });
    };

    const startEdit = (u: UserItem) => {
        setEditingUser(u);
        setShowCreate(false);
        editForm.setData({
            name: u.name,
            email: u.email,
            password: '',
            role: u.roles[0] ?? 'operator',
            status: u.status,
            server_ids: [...(u.workspace_server_ids ?? [])],
        });
        editForm.clearErrors();
    };

    const submitEdit = (e: FormEvent) => {
        e.preventDefault();
        if (!editingUser) return;
        editForm.patch(`/access-control/users/${editingUser.id}`, {
            preserveScroll: true,
            onSuccess: () => {
                setEditingUser(null);
                editForm.reset('password');
            },
        });
    };

    const deleteUser = (u: UserItem) => {
        if (u.id === currentUserId) return;
        router.delete(`/access-control/users/${u.id}`, { preserveScroll: true });
    };

    const togglePermission = (roleId: number, permissionId: number, currentlyEnabled: boolean) => {
        router.post(
            '/access-control/role-permissions',
            {
                role_id: roleId,
                permission_id: permissionId,
                enabled: !currentlyEnabled,
            },
            {
                preserveScroll: true,
            },
        );
    };

    const sendTestTelegram = () => {
        setTestingTelegram(true);
        setTelegramMsg(null);
        router.post(
            '/access-control/telegram/test',
            {},
            {
                preserveScroll: true,
                onSuccess: () => {
                    setTelegramMsg({ ok: true, text: '✓ Pesan test berhasil dikirim ke Telegram.' });
                },
                onError: (errs) => {
                    const first = Object.values(errs)[0] ?? 'Gagal mengirim pesan test ke Telegram.';
                    setTelegramMsg({ ok: false, text: first });
                },
                onFinish: () => setTestingTelegram(false),
            },
        );
    };

    const dispatchAllProbes = () => {
        setDispatchingAll(true);
        router.post(
            '/access-control/schedules/dispatch',
            {},
            {
                preserveScroll: true,
                onFinish: () => setDispatchingAll(false),
            },
        );
    };

    return (
        <AppLayout title="Access Control (Users, RBAC & Integrations)">
            <div className="space-y-6">
                <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                    <button
                        type="button"
                        onClick={() => setActiveTab('firewall')}
                        className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                            activeTab === 'firewall'
                                ? 'bg-sky-600 text-white shadow-sm'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                    >
                        IP &amp; Firewall Access
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('rbac')}
                        className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                            activeTab === 'rbac'
                                ? 'bg-sky-600 text-white shadow-sm'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                    >
                        Users, RBAC &amp; Telegram
                    </button>
                </div>

                {activeTab === 'firewall' ? (
                    <AccessFirewallPanel {...accessData} />
                ) : (
                    <div className="space-y-8">
                        <div className="grid gap-6 lg:grid-cols-2">
                            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                            Telegram Alert Integration
                                        </h2>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                            Isi langsung token & Chat ID di sini (tersimpan di database, langsung aktif
                                            tanpa restart worker).
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={sendTestTelegram}
                                        disabled={
                                            testingTelegram ||
                                            !telegramStatus.token_configured ||
                                            !telegramStatus.chat_id_configured
                                        }
                                        className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs font-semibold text-sky-700 transition hover:bg-sky-500/20 disabled:opacity-50 dark:text-sky-300"
                                    >
                                        {testingTelegram ? 'Sending...' : 'Test Telegram (All Servers)'}
                                    </button>
                                </div>

                                <form onSubmit={submitTelegram} className="mt-4 space-y-3">
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <div>
                                            <div className="flex items-center justify-between">
                                                <label className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                    TELEGRAM_BOT_TOKEN
                                                </label>
                                                {telegramStatus.token_configured && (
                                                    <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                                                        Active: {telegramStatus.token_masked}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="relative mt-1">
                                                <input
                                                    type={showBotToken ? 'text' : 'password'}
                                                    value={telegramForm.data.bot_token}
                                                    onChange={(e) => telegramForm.setData('bot_token', e.target.value)}
                                                    placeholder={
                                                        telegramStatus.token_configured
                                                            ? 'Kosongkan jika tidak diubah'
                                                            : '123456:ABC-DEF...'
                                                    }
                                                    className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-3 pr-14 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowBotToken((v) => !v)}
                                                    className="absolute inset-y-0 right-0 px-2.5 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                                                >
                                                    {showBotToken ? 'Hide' : 'Show'}
                                                </button>
                                            </div>
                                            {telegramForm.errors.bot_token && (
                                                <p className="mt-1 text-[11px] text-rose-500">
                                                    {telegramForm.errors.bot_token}
                                                </p>
                                            )}
                                        </div>

                                        <div>
                                            <label className="block font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                TELEGRAM_CHAT_ID
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                value={telegramForm.data.chat_id}
                                                onChange={(e) => telegramForm.setData('chat_id', e.target.value)}
                                                placeholder="-1001234567890"
                                                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                            />
                                            {telegramForm.errors.chat_id && (
                                                <p className="mt-1 text-[11px] text-rose-500">
                                                    {telegramForm.errors.chat_id}
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div className="text-xs">
                                            {telegramMsg && (
                                                <span
                                                    className={`font-medium ${
                                                        telegramMsg.ok
                                                            ? 'text-emerald-600 dark:text-emerald-400'
                                                            : 'text-rose-600 dark:text-rose-400'
                                                    }`}
                                                >
                                                    {telegramMsg.text}
                                                </span>
                                            )}
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={telegramForm.processing}
                                            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                                        >
                                            {telegramForm.processing ? 'Saving...' : 'Save Telegram'}
                                        </button>
                                    </div>
                                </form>
                            </section>

                            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                            Active Schedules (All Servers)
                                        </h2>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                            Jadwal otomatis di <code>schedule:work</code> & riwayat eksekusi terakhir.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={dispatchAllProbes}
                                        disabled={dispatchingAll}
                                        className="rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                                    >
                                        {dispatchingAll ? 'Dispatching...' : 'Run monitor:dispatch Now'}
                                    </button>
                                </div>

                                <div className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                                    {schedules.map((sch) => (
                                        <div key={sch.command} className="px-4 py-2.5 text-xs">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="font-mono font-semibold text-sky-600 dark:text-sky-300">
                                                    {sch.command}
                                                </span>
                                                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                                    {sch.cadence} · {sch.scope}
                                                </span>
                                            </div>
                                            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                                {sch.description}
                                            </p>
                                        </div>
                                    ))}
                                </div>

                                {recentRuns.length > 0 && (
                                    <div className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
                                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                                            Last Run:
                                        </span>{' '}
                                        <span className="font-mono">
                                            #{recentRuns[0].id} ({recentRuns[0].trigger}) · {recentRuns[0].status} ·{' '}
                                            {recentRuns[0].completed_jobs}/{recentRuns[0].expected_jobs} checks ·{' '}
                                            {formatWib(recentRuns[0].started_at)}
                                        </span>
                                    </div>
                                )}
                            </section>
                        </div>

                        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                        User Management
                                    </h2>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Create, edit, disable, or remove operator accounts and assign RBAC roles.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowCreate((v) => !v);
                                        setEditingUser(null);
                                    }}
                                    className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-600"
                                >
                                    {showCreate ? 'Cancel' : '+ Add User'}
                                </button>
                            </div>

                            {showCreate && (
                                <form
                                    onSubmit={submitCreate}
                                    className="mb-6 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60 md:grid-cols-5"
                                >
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">Name</label>
                                        <input
                                            type="text"
                                            required
                                            value={createForm.data.name}
                                            onChange={(e) => createForm.setData('name', e.target.value)}
                                            placeholder="Operator Name"
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        />
                                        {createForm.errors.name && (
                                            <p className="mt-1 text-[11px] text-rose-500">{createForm.errors.name}</p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">
                                            Email
                                        </label>
                                        <input
                                            type="email"
                                            required
                                            value={createForm.data.email}
                                            onChange={(e) => createForm.setData('email', e.target.value)}
                                            placeholder="user@company.com"
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        />
                                        {createForm.errors.email && (
                                            <p className="mt-1 text-[11px] text-rose-500">{createForm.errors.email}</p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">
                                            Password (min 8)
                                        </label>
                                        <input
                                            type="password"
                                            required
                                            minLength={8}
                                            value={createForm.data.password}
                                            onChange={(e) => createForm.setData('password', e.target.value)}
                                            placeholder="••••••••"
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        />
                                        {createForm.errors.password && (
                                            <p className="mt-1 text-[11px] text-rose-500">
                                                {createForm.errors.password}
                                            </p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">Role</label>
                                        <select
                                            value={createForm.data.role}
                                            onChange={(e) => createForm.setData('role', e.target.value)}
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        >
                                            {roles.map((r) => (
                                                <option key={r.id} value={r.name}>
                                                    {r.name}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="flex items-end gap-2">
                                        <div className="flex-1">
                                            <label className="block text-xs text-slate-500 dark:text-slate-400">
                                                Status
                                            </label>
                                            <select
                                                value={createForm.data.status}
                                                onChange={(e) => createForm.setData('status', e.target.value)}
                                                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                            >
                                                <option value="active">active</option>
                                                <option value="disabled">disabled</option>
                                            </select>
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={createForm.processing}
                                            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                                        >
                                            {createForm.processing ? 'Saving...' : 'Create'}
                                        </button>
                                    </div>
                                    <div className="md:col-span-5 border-t border-slate-200 pt-3 dark:border-slate-800">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                                                User Workspace (Server)
                                                <span className="ml-2 font-normal text-slate-400">
                                                    — Kosongkan untuk akses semua server
                                                </span>
                                            </label>
                                            {createForm.data.server_ids.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => createForm.setData('server_ids', [])}
                                                    className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                                                >
                                                    Reset (Semua Server)
                                                </button>
                                            )}
                                        </div>
                                        <div className="mt-2 grid max-h-40 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
                                            {servers.map((srv) => {
                                                const checked = createForm.data.server_ids.includes(srv.id);
                                                return (
                                                    <label
                                                        key={srv.id}
                                                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                                                            checked
                                                                ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                                                                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                                                        }`}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={checked}
                                                            onChange={() =>
                                                                createForm.setData(
                                                                    'server_ids',
                                                                    toggleServerSelection(
                                                                        createForm.data.server_ids,
                                                                        srv.id,
                                                                    ),
                                                                )
                                                            }
                                                            className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                                                        />
                                                        <span className="truncate font-medium">{srv.label}</span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </form>
                            )}

                            {editingUser && (
                                <form
                                    onSubmit={submitEdit}
                                    className="mb-6 grid gap-4 rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 dark:bg-sky-950/20 md:grid-cols-5"
                                >
                                    <div className="md:col-span-5 flex items-center justify-between text-xs font-semibold text-sky-700 dark:text-sky-300">
                                        <span>Editing user: {editingUser.email}</span>
                                        <button
                                            type="button"
                                            onClick={() => setEditingUser(null)}
                                            className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">Name</label>
                                        <input
                                            type="text"
                                            required
                                            value={editForm.data.name}
                                            onChange={(e) => editForm.setData('name', e.target.value)}
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        />
                                        {editForm.errors.name && (
                                            <p className="mt-1 text-[11px] text-rose-500">{editForm.errors.name}</p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">
                                            Email
                                        </label>
                                        <input
                                            type="email"
                                            required
                                            value={editForm.data.email}
                                            onChange={(e) => editForm.setData('email', e.target.value)}
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        />
                                        {editForm.errors.email && (
                                            <p className="mt-1 text-[11px] text-rose-500">{editForm.errors.email}</p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">
                                            New Password (optional)
                                        </label>
                                        <input
                                            type="password"
                                            value={editForm.data.password}
                                            onChange={(e) => editForm.setData('password', e.target.value)}
                                            placeholder="Leave blank to keep"
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        />
                                        {editForm.errors.password && (
                                            <p className="mt-1 text-[11px] text-rose-500">{editForm.errors.password}</p>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-slate-500 dark:text-slate-400">Role</label>
                                        <select
                                            value={editForm.data.role}
                                            onChange={(e) => editForm.setData('role', e.target.value)}
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                        >
                                            {roles.map((r) => (
                                                <option key={r.id} value={r.name}>
                                                    {r.name}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="flex items-end gap-2">
                                        <div className="flex-1">
                                            <label className="block text-xs text-slate-500 dark:text-slate-400">
                                                Status
                                            </label>
                                            <select
                                                value={editForm.data.status}
                                                onChange={(e) => editForm.setData('status', e.target.value)}
                                                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                            >
                                                <option value="active">active</option>
                                                <option value="disabled">disabled</option>
                                            </select>
                                            {editForm.errors.status && (
                                                <p className="mt-1 text-[11px] text-rose-500">
                                                    {editForm.errors.status}
                                                </p>
                                            )}
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={editForm.processing}
                                            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                                        >
                                            {editForm.processing ? 'Saving...' : 'Update'}
                                        </button>
                                    </div>
                                    <div className="md:col-span-5 border-t border-sky-500/20 pt-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                                                User Workspace (Server)
                                                <span className="ml-2 font-normal text-slate-400">
                                                    — Kosongkan untuk akses semua server
                                                </span>
                                            </label>
                                            {editForm.data.server_ids.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => editForm.setData('server_ids', [])}
                                                    className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                                                >
                                                    Reset (Semua Server)
                                                </button>
                                            )}
                                        </div>
                                        <div className="mt-2 grid max-h-40 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
                                            {servers.map((srv) => {
                                                const checked = editForm.data.server_ids.includes(srv.id);
                                                return (
                                                    <label
                                                        key={srv.id}
                                                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                                                            checked
                                                                ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                                                                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                                                        }`}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={checked}
                                                            onChange={() =>
                                                                editForm.setData(
                                                                    'server_ids',
                                                                    toggleServerSelection(
                                                                        editForm.data.server_ids,
                                                                        srv.id,
                                                                    ),
                                                                )
                                                            }
                                                            className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                                                        />
                                                        <span className="truncate font-medium">{srv.label}</span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </form>
                            )}

                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                            <th className="py-2.5 pr-4">Name</th>
                                            <th className="py-2.5 pr-4">Email</th>
                                            <th className="py-2.5 pr-4">Role</th>
                                            <th className="py-2.5 pr-4">Workspace</th>
                                            <th className="py-2.5 pr-4">Status</th>
                                            <th className="py-2.5 pr-4">Last Login</th>
                                            <th className="py-2.5 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                        {usersPagination.paginatedItems.map((u) => {
                                            const isSelf = u.id === currentUserId;
                                            return (
                                                <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                                                    <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-white">
                                                        {u.name}
                                                        {isSelf && (
                                                            <span className="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-700 dark:text-sky-300">
                                                                YOU
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                        {u.email}
                                                    </td>
                                                    <td className="py-2.5 pr-4">
                                                        <div className="flex flex-wrap gap-1">
                                                            {u.roles.map((role) => (
                                                                <span
                                                                    key={role}
                                                                    className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] uppercase text-amber-700 dark:bg-slate-800 dark:text-amber-300"
                                                                >
                                                                    {role}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </td>
                                                    <td className="py-2.5 pr-4">
                                                        {!u.workspace_server_ids ||
                                                        u.workspace_server_ids.length === 0 ? (
                                                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                                                Semua Server
                                                            </span>
                                                        ) : (
                                                            <div className="flex flex-wrap gap-1">
                                                                {u.workspace_server_ids.slice(0, 3).map((sid) => {
                                                                    const srv = servers.find((s) => s.id === sid);
                                                                    return (
                                                                        <span
                                                                            key={sid}
                                                                            className="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300"
                                                                        >
                                                                            {srv ? srv.label : `#${sid}`}
                                                                        </span>
                                                                    );
                                                                })}
                                                                {u.workspace_server_ids.length > 3 && (
                                                                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                                                        +{u.workspace_server_ids.length - 3} lainnya
                                                                    </span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 pr-4 text-xs">
                                                        <span
                                                            className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                                                                u.status === 'active'
                                                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                                            }`}
                                                        >
                                                            {u.status}
                                                        </span>
                                                    </td>
                                                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                        {u.last_login_at ? formatWib(u.last_login_at) : 'Never'}
                                                    </td>
                                                    <td className="py-2.5 text-right">
                                                        <div className="inline-flex items-center gap-2">
                                                            <button
                                                                type="button"
                                                                onClick={() => startEdit(u)}
                                                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                                            >
                                                                Edit
                                                            </button>
                                                            {!isSelf && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => deleteUser(u)}
                                                                    className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
                                                                >
                                                                    Delete
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                            <TablePagination
                                total={users.length}
                                page={usersPagination.page}
                                pageSize={usersPagination.pageSize}
                                onPageChange={usersPagination.setPage}
                                onPageSizeChange={usersPagination.setPageSize}
                            />
                        </section>

                        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                        Role & Permission Matrix
                                    </h2>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Changes take effect immediately in backend policies and dynamic sidebar
                                        navigation.
                                    </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setEditingRole(null);
                                            roleForm.setData({ name: '', description: '' });
                                            setShowRoleForm((v) => !v);
                                        }}
                                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                    >
                                        + Role
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setEditingPerm(null);
                                            permForm.setData({ name: '', description: '' });
                                            setShowPermForm((v) => !v);
                                        }}
                                        className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                                    >
                                        + Permission
                                    </button>
                                </div>
                            </div>

                            {(showRoleForm || editingRole) && (
                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        if (editingRole) {
                                            roleForm.patch(`/access-control/roles/${editingRole.id}`, {
                                                preserveScroll: true,
                                                onSuccess: () => {
                                                    setEditingRole(null);
                                                    setShowRoleForm(false);
                                                    roleForm.reset();
                                                },
                                            });
                                        } else {
                                            roleForm.post('/access-control/roles', {
                                                preserveScroll: true,
                                                onSuccess: () => {
                                                    setShowRoleForm(false);
                                                    roleForm.reset();
                                                },
                                            });
                                        }
                                    }}
                                    className="mb-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60"
                                >
                                    <input
                                        type="text"
                                        placeholder="Role name (e.g. auditor)"
                                        value={roleForm.data.name}
                                        onChange={(e) => roleForm.setData('name', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Description (optional)"
                                        value={roleForm.data.description}
                                        onChange={(e) => roleForm.setData('description', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="submit"
                                            disabled={roleForm.processing}
                                            className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                                        >
                                            {editingRole ? 'Update Role' : 'Create Role'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setEditingRole(null);
                                                setShowRoleForm(false);
                                            }}
                                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </form>
                            )}

                            {(showPermForm || editingPerm) && (
                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        if (editingPerm) {
                                            permForm.patch(`/access-control/permissions/${editingPerm.id}`, {
                                                preserveScroll: true,
                                                onSuccess: () => {
                                                    setEditingPerm(null);
                                                    setShowPermForm(false);
                                                    permForm.reset();
                                                },
                                            });
                                        } else {
                                            permForm.post('/access-control/permissions', {
                                                preserveScroll: true,
                                                onSuccess: () => {
                                                    setShowPermForm(false);
                                                    permForm.reset();
                                                },
                                            });
                                        }
                                    }}
                                    className="mb-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60"
                                >
                                    <input
                                        type="text"
                                        placeholder="Permission name (e.g. billing.view)"
                                        value={permForm.data.name}
                                        onChange={(e) => permForm.setData('name', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Description (optional)"
                                        value={permForm.data.description}
                                        onChange={(e) => permForm.setData('description', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="submit"
                                            disabled={permForm.processing}
                                            className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                                        >
                                            {editingPerm ? 'Update Permission' : 'Create Permission'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setEditingPerm(null);
                                                setShowPermForm(false);
                                            }}
                                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </form>
                            )}

                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                            <th className="py-3 pr-4">Permission</th>
                                            {roles.map((role) => (
                                                <th key={role.id} className="px-4 py-3 text-center font-mono">
                                                    <div>{role.name}</div>
                                                    <div className="mt-1 flex justify-center gap-1.5 font-sans text-[10px] font-normal normal-case">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setEditingRole(role);
                                                                setShowRoleForm(true);
                                                                roleForm.setData({
                                                                    name: role.name,
                                                                    description: role.description ?? '',
                                                                });
                                                            }}
                                                            className="text-sky-600 hover:underline dark:text-sky-400"
                                                        >
                                                            edit
                                                        </button>
                                                        {!['owner', 'operator', 'viewer', 'service'].includes(
                                                            role.name,
                                                        ) && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setDeleteTarget({
                                                                        type: 'role',
                                                                        id: role.id,
                                                                        label: role.name,
                                                                    })
                                                                }
                                                                className="text-rose-600 hover:underline dark:text-rose-400"
                                                            >
                                                                del
                                                            </button>
                                                        )}
                                                    </div>
                                                </th>
                                            ))}
                                            <th className="py-3 pl-4 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                        {permissionsPagination.paginatedItems.map((perm) => (
                                            <tr key={perm.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                                                <td className="py-3 pr-4">
                                                    <div className="font-mono text-xs text-sky-600 dark:text-sky-300">
                                                        {perm.name}
                                                    </div>
                                                    {perm.description && (
                                                        <div className="text-xs text-slate-500 dark:text-slate-400">
                                                            {perm.description}
                                                        </div>
                                                    )}
                                                </td>
                                                {roles.map((role) => {
                                                    const checked = role.permissions.includes(perm.name);
                                                    const locked =
                                                        role.name === 'owner' && perm.name === 'roles.manage';

                                                    return (
                                                        <td key={role.id} className="px-4 py-3 text-center">
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                disabled={locked}
                                                                onChange={() =>
                                                                    togglePermission(role.id, perm.id, checked)
                                                                }
                                                                aria-label={`${role.name} ${perm.name}`}
                                                                className="h-4 w-4 rounded border-slate-300 bg-slate-50 text-sky-500 focus:ring-sky-500 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950"
                                                            />
                                                        </td>
                                                    );
                                                })}
                                                <td className="py-3 pl-4 text-right text-xs">
                                                    <div className="flex justify-end gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setEditingPerm(perm);
                                                                setShowPermForm(true);
                                                                permForm.setData({
                                                                    name: perm.name,
                                                                    description: perm.description ?? '',
                                                                });
                                                            }}
                                                            className="text-sky-600 hover:underline dark:text-sky-400"
                                                        >
                                                            Edit
                                                        </button>
                                                        {perm.name !== 'roles.manage' && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setDeleteTarget({
                                                                        type: 'permission',
                                                                        id: perm.id,
                                                                        label: perm.name,
                                                                    })
                                                                }
                                                                className="text-rose-600 hover:underline dark:text-rose-400"
                                                            >
                                                                Delete
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <TablePagination
                                total={permissions.length}
                                page={permissionsPagination.page}
                                pageSize={permissionsPagination.pageSize}
                                onPageChange={permissionsPagination.setPage}
                                onPageSizeChange={permissionsPagination.setPageSize}
                            />
                        </section>

                        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <div className="mb-4 flex items-center justify-between gap-3">
                                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                    Dynamic Navigation Registry
                                </h2>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditingMenu(null);
                                        menuForm.setData({
                                            title: '',
                                            route_name: '',
                                            href: '',
                                            icon: 'shield-check',
                                            permission_name: '',
                                            sort_order: 55,
                                            is_active: true,
                                        });
                                        setShowMenuForm((v) => !v);
                                    }}
                                    className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                                >
                                    + Menu
                                </button>
                            </div>

                            {(showMenuForm || editingMenu) && (
                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        if (editingMenu) {
                                            menuForm.patch(`/access-control/menus/${editingMenu.id}`, {
                                                preserveScroll: true,
                                                onSuccess: () => {
                                                    setEditingMenu(null);
                                                    setShowMenuForm(false);
                                                    menuForm.reset();
                                                },
                                            });
                                        } else {
                                            menuForm.post('/access-control/menus', {
                                                preserveScroll: true,
                                                onSuccess: () => {
                                                    setShowMenuForm(false);
                                                    menuForm.reset();
                                                },
                                            });
                                        }
                                    }}
                                    className="mb-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60"
                                >
                                    <input
                                        type="text"
                                        placeholder="Title (e.g. My Access)"
                                        value={menuForm.data.title}
                                        onChange={(e) => menuForm.setData('title', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Route name (e.g. access.index)"
                                        value={menuForm.data.route_name}
                                        onChange={(e) => menuForm.setData('route_name', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Path (e.g. /access)"
                                        value={menuForm.data.href}
                                        onChange={(e) => menuForm.setData('href', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Icon (e.g. shield-check)"
                                        value={menuForm.data.icon}
                                        onChange={(e) => menuForm.setData('icon', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <select
                                        value={menuForm.data.permission_name}
                                        onChange={(e) => menuForm.setData('permission_name', e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    >
                                        <option value="">Public (Authenticated)</option>
                                        {permissions.map((p) => (
                                            <option key={p.id} value={p.name}>
                                                {p.name}
                                            </option>
                                        ))}
                                    </select>
                                    <input
                                        type="number"
                                        placeholder="Sort order"
                                        value={menuForm.data.sort_order}
                                        onChange={(e) => menuForm.setData('sort_order', Number(e.target.value))}
                                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                                        <input
                                            type="checkbox"
                                            checked={menuForm.data.is_active}
                                            onChange={(e) => menuForm.setData('is_active', e.target.checked)}
                                        />
                                        Active
                                    </label>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="submit"
                                            disabled={menuForm.processing}
                                            className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                                        >
                                            {editingMenu ? 'Update Menu' : 'Create Menu'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setEditingMenu(null);
                                                setShowMenuForm(false);
                                            }}
                                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </form>
                            )}

                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                            <th className="py-2 pr-4">Order</th>
                                            <th className="py-2 pr-4">Title</th>
                                            <th className="py-2 pr-4">Path</th>
                                            <th className="py-2 pr-4">Required Permission</th>
                                            <th className="py-2 pr-4">Status</th>
                                            <th className="py-2 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                        {menusPagination.paginatedItems.map((menu) => (
                                            <tr key={menu.id}>
                                                <td className="py-2.5 pr-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                                                    {menu.sort_order}
                                                </td>
                                                <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-white">
                                                    {menu.title}
                                                </td>
                                                <td className="py-2.5 pr-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                    {menu.href}
                                                </td>
                                                <td className="py-2.5 pr-4 font-mono text-xs text-amber-600 dark:text-amber-300">
                                                    {menu.permission_name ?? 'Public (Authenticated)'}
                                                </td>
                                                <td className="py-2.5 pr-4 text-xs">
                                                    <span
                                                        className={`rounded px-2 py-0.5 ${
                                                            menu.is_active
                                                                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                                                : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                                        }`}
                                                    >
                                                        {menu.is_active ? 'Active' : 'Disabled'}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 text-right text-xs">
                                                    <div className="flex justify-end gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setEditingMenu(menu);
                                                                setShowMenuForm(true);
                                                                menuForm.setData({
                                                                    title: menu.title,
                                                                    route_name: menu.route_name,
                                                                    href: menu.href,
                                                                    icon: menu.icon,
                                                                    permission_name: menu.permission_name ?? '',
                                                                    sort_order: menu.sort_order,
                                                                    is_active: menu.is_active,
                                                                });
                                                            }}
                                                            className="text-sky-600 hover:underline dark:text-sky-400"
                                                        >
                                                            Edit
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setDeleteTarget({
                                                                    type: 'menu',
                                                                    id: menu.id,
                                                                    label: menu.title,
                                                                })
                                                            }
                                                            className="text-rose-600 hover:underline dark:text-rose-400"
                                                        >
                                                            Delete
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <TablePagination
                                total={menus.length}
                                page={menusPagination.page}
                                pageSize={menusPagination.pageSize}
                                onPageChange={menusPagination.setPage}
                                onPageSizeChange={menusPagination.setPageSize}
                            />
                        </section>
                    </div>
                )}
            </div>

            {deleteTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
                    <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                            Konfirmasi Hapus{' '}
                            {deleteTarget.type === 'role'
                                ? 'Role'
                                : deleteTarget.type === 'permission'
                                  ? 'Permission'
                                  : 'Menu'}
                        </h3>
                        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                            Apakah Anda yakin ingin menghapus{' '}
                            <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                                {deleteTarget.label}
                            </span>
                            ? Tindakan ini tidak dapat dibatalkan.
                        </p>
                        <div className="mt-5 flex justify-end gap-3">
                            <button
                                type="button"
                                disabled={deleting}
                                onClick={() => setDeleteTarget(null)}
                                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                disabled={deleting}
                                onClick={executeDelete}
                                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {deleting ? 'Menghapus...' : 'Ya, Hapus'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </AppLayout>
    );
}
