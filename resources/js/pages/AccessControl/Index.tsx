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

interface AccessControlProps {
    users: UserItem[];
    currentUserId: number;
    roles: RoleItem[];
    permissions: PermissionItem[];
    menus: NavMenuItem[];
}

export default function AccessControlIndex({
    users,
    currentUserId,
    roles,
    permissions,
    menus,
}: AccessControlProps) {
    const [showCreate, setShowCreate] = useState(false);
    const [editingUser, setEditingUser] = useState<UserItem | null>(null);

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

    return (
        <AppLayout title="Access Control (Users, RBAC & Menus)">
            <div className="space-y-8">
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
                                                {u.last_login_at ?? 'Never'}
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
