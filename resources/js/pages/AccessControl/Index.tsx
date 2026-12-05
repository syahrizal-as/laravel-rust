import { router } from '@inertiajs/react';
import AppLayout from '../../layouts/AppLayout';
import type { NavMenuItem } from '../../types';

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
    roles: RoleItem[];
    permissions: PermissionItem[];
    menus: NavMenuItem[];
}

export default function AccessControlIndex({ roles, permissions, menus }: AccessControlProps) {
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
        <AppLayout title="Access Control (RBAC & Dynamic Menus)">
            <div className="space-y-8">
                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-6">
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
                                <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
                                            <div className="font-mono text-xs text-emerald-300">{perm.name}</div>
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
                                                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-emerald-500 focus:ring-emerald-500 disabled:opacity-40"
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

                <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none p-6">
                    <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-white">
                        Dynamic Navigation Registry
                    </h2>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
                                        <td className="py-2.5 pr-4 font-mono text-xs text-amber-300">
                                            {menu.permission_name ?? 'Public (Authenticated)'}
                                        </td>
                                        <td className="py-2.5 text-xs">
                                            <span
                                                className={`rounded px-2 py-0.5 ${
                                                    menu.is_active
                                                        ? 'bg-emerald-500/15 text-emerald-300'
                                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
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
