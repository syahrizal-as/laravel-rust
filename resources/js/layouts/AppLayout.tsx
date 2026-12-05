import { Head, Link, router, usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';
import { useTheme } from '../hooks/useTheme';
import type { NavMenuItem, SharedProps } from '../types';

interface AppLayoutProps {
    title: string;
    children: ReactNode;
}

const ICON_BADGES: Record<string, string> = {
    'layout-dashboard': 'DB',
    server: 'SV',
    'bell-ring': 'AL',
    'file-bar-chart': 'RP',
    'shield-check': 'AU',
    'key-round': 'AC',
};

function MenuBadge({ icon }: { icon: string }) {
    return (
        <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-slate-200 font-mono text-[10px] font-semibold text-emerald-700 dark:bg-slate-800 dark:text-emerald-400">
            {ICON_BADGES[icon] ?? '•'}
        </span>
    );
}

export default function AppLayout({ title, children }: AppLayoutProps) {
    const { auth, navigation, name, status } = usePage<SharedProps>().props;
    const { theme, toggleTheme } = useTheme();
    const currentPath = typeof window !== 'undefined' ? window.location.pathname : '';

    const handleLogout = () => {
        router.post('/logout');
    };

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
            <Head title={`${title} — ${name}`} />

            <div className="flex min-h-screen">
                <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70">
                    <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
                        <div>
                            <div className="text-sm font-semibold tracking-wide text-slate-900 dark:text-white">
                                Hermes Sentinel
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Read-Only Observability
                            </div>
                        </div>
                        <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                            WIB
                        </span>
                    </div>

                    <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
                        {navigation.map((item: NavMenuItem) => {
                            const active =
                                currentPath === item.href ||
                                (item.href !== '/dashboard' && currentPath.startsWith(item.href));

                            return (
                                <Link
                                    key={item.id}
                                    href={item.href}
                                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                                        active
                                            ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300'
                                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
                                    }`}
                                >
                                    <MenuBadge icon={item.icon} />
                                    <span>{item.title}</span>
                                </Link>
                            );
                        })}
                    </nav>

                    {auth && (
                        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
                            <div className="mb-3">
                                <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                                    {auth.user.name}
                                </div>
                                <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                                    {auth.user.email}
                                </div>
                                <div className="mt-2 flex flex-wrap gap-1">
                                    {auth.roles.map((role) => (
                                        <span
                                            key={role}
                                            className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-amber-700 dark:bg-slate-800 dark:text-amber-300"
                                        >
                                            {role}
                                        </span>
                                    ))}
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={handleLogout}
                                className="w-full rounded-lg border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
                            >
                                Sign out
                            </button>
                        </div>
                    )}
                </aside>

                <main className="flex-1">
                    <header className="flex h-16 items-center justify-between border-b border-slate-200 bg-white/80 px-8 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80">
                        <h1 className="text-lg font-semibold text-slate-900 dark:text-white">{title}</h1>
                        <div className="flex items-center gap-4">
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                                Timezone: Asia/Jakarta (WIB)
                            </span>
                            <button
                                type="button"
                                onClick={toggleTheme}
                                aria-label="Toggle dark mode"
                                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                {theme === 'dark' ? '☀ Light' : '☾ Dark'}
                            </button>
                        </div>
                    </header>

                    <div className="p-8">
                        {status && (
                            <div
                                role="status"
                                className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-800 dark:text-emerald-200"
                            >
                                {status}
                            </div>
                        )}
                        {children}
                    </div>
                </main>
            </div>
        </div>
    );
}
