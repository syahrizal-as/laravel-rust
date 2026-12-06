import { router, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import type { NavMenuItem } from '../../types';

interface UserItem {
    id: number;
    name: string;
    email: string;
    status: string;
    roles: string[];
    last_login_at: string | null;
    created_at: string;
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
    currentUserId: number;
    roles: RoleItem[];
    permissions: PermissionItem[];
    menus: NavMenuItem[];
    telegramStatus: TelegramStatus;
    schedules: ScheduleEntry[];
    recentRuns: MonitoringRunItem[];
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
    currentUserId,
    roles,
    permissions,
    menus,
    telegramStatus,
    schedules,
    recentRuns,
}: AccessControlProps) {
    const [showCreate, setShowCreate] = useState(false);
    const [editingUser, setEditingUser] = useState<UserItem | null>(null);
    const [testingTelegram, setTestingTelegram] = useState(false);
    const [telegramMsg, setTelegramMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [showBotToken, setShowBotToken] = useState(false);
    const [dispatchingAll, setDispatchingAll] = useState(false);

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
    });

    const editForm = useForm({
        name: '',
        email: '',
        password: '',
        role: 'operator',
        status: 'active',
    });

    const submitCreate = (e: FormEvent) => {
        e.preventDefault();
        createForm.post('/access-control/users', {
            preserveScroll: true,
            onSuccess: () => {
                createForm.reset('name', 'email', 'password');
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
            <div className="space-y-8">
                <div className="grid gap-6 lg:grid-cols-2">
                    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                    Telegram Alert Integration
                                </h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Isi langsung token & Chat ID di sini (tersimpan di database, langsung aktif tanpa
                                    restart worker).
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
                                        <p className="mt-1 text-[11px] text-rose-500">{telegramForm.errors.chat_id}</p>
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
                            <h2 className="text-base font-semibold text-slate-900 dark:text-white">User Management</h2>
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
                                <label className="block text-xs text-slate-500 dark:text-slate-400">Email</label>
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
                                    <p className="mt-1 text-[11px] text-rose-500">{createForm.errors.password}</p>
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
                                    <label className="block text-xs text-slate-500 dark:text-slate-400">Status</label>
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
                                <label className="block text-xs text-slate-500 dark:text-slate-400">Email</label>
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
                                    <label className="block text-xs text-slate-500 dark:text-slate-400">Status</label>
                                    <select
                                        value={editForm.data.status}
                                        onChange={(e) => editForm.setData('status', e.target.value)}
                                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                                    >
                                        <option value="active">active</option>
                                        <option value="disabled">disabled</option>
                                    </select>
                                    {editForm.errors.status && (
                                        <p className="mt-1 text-[11px] text-rose-500">{editForm.errors.status}</p>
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
                        </form>
                    )}

                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="py-2.5 pr-4">Name</th>
                                    <th className="py-2.5 pr-4">Email</th>
                                    <th className="py-2.5 pr-4">Role</th>
                                    <th className="py-2.5 pr-4">Status</th>
                                    <th className="py-2.5 pr-4">Last Login</th>
                                    <th className="py-2.5 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {users.map((u) => {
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
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="mb-4">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                            Role & Permission Matrix
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            Changes take effect immediately in backend policies and dynamic sidebar navigation.
                        </p>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="py-3 pr-4">Permission</th>
                                    {roles.map((role) => (
                                        <th key={role.id} className="px-4 py-3 text-center font-mono">
                                            {role.name}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {permissions.map((perm) => (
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
                                            const locked = role.name === 'owner' && perm.name === 'roles.manage';

                                            return (
                                                <td key={role.id} className="px-4 py-3 text-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={checked}
                                                        disabled={locked}
                                                        onChange={() => togglePermission(role.id, perm.id, checked)}
                                                        aria-label={`${role.name} ${perm.name}`}
                                                        className="h-4 w-4 rounded border-slate-300 bg-slate-50 text-sky-500 focus:ring-sky-500 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950"
                                                    />
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-white">
                        Dynamic Navigation Registry
                    </h2>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <th className="py-2 pr-4">Order</th>
                                    <th className="py-2 pr-4">Title</th>
                                    <th className="py-2 pr-4">Path</th>
                                    <th className="py-2 pr-4">Required Permission</th>
                                    <th className="py-2">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                                {menus.map((menu) => (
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
                                        <td className="py-2.5 text-xs">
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
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        </AppLayout>
    );
}
