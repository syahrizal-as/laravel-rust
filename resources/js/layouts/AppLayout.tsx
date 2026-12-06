import { Head, Link, router, usePage } from '@inertiajs/react';
import { type ReactNode, useEffect, useState } from 'react';
import { useTheme } from '../hooks/useTheme';
import type { NavMenuItem, SharedProps } from '../types';

interface AppLayoutProps {
    title: string;
    children: ReactNode;
}

function MenuIcon({ icon }: { icon: string }) {
    const svgProps = {
        className: 'h-4 w-4 shrink-0',
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        'aria-hidden': true,
    };

    switch (icon) {
        case 'layout-dashboard':
            return (
                <svg {...svgProps}>
                    <rect width="7" height="9" x="3" y="3" rx="1" />
                    <rect width="7" height="5" x="14" y="3" rx="1" />
                    <rect width="7" height="9" x="14" y="12" rx="1" />
                    <rect width="7" height="5" x="3" y="16" rx="1" />
                </svg>
            );
        case 'server':
            return (
                <svg {...svgProps}>
                    <rect width="20" height="8" x="2" y="2" rx="2" ry="2" />
                    <rect width="20" height="8" x="2" y="14" rx="2" ry="2" />
                    <line x1="6" x2="6.01" y1="6" y2="6" />
                    <line x1="6" x2="6.01" y1="18" y2="18" />
                </svg>
            );
        case 'bell-ring':
            return (
                <svg {...svgProps}>
                    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                    <path d="M4 2C2.8 3.7 2 5.7 2 8" />
                    <path d="M22 8c0-2.3-.8-4.3-2-6" />
                </svg>
            );
        case 'file-bar-chart':
            return (
                <svg {...svgProps}>
                    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
                    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
                    <path d="M8 18v-2" />
                    <path d="M12 18v-4" />
                    <path d="M16 18v-6" />
                </svg>
            );
        case 'shield-check':
            return (
                <svg {...svgProps}>
                    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                    <path d="m9 12 2 2 4-4" />
                </svg>
            );
        case 'shield-alert':
            return (
                <svg {...svgProps}>
                    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                    <path d="M12 8v4" />
                    <path d="M12 16h.01" />
                </svg>
            );
        case 'key-round':
            return (
                <svg {...svgProps}>
                    <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />
                    <circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
                </svg>
            );
        default:
            return (
                <svg {...svgProps}>
                    <circle cx="12" cy="12" r="3" />
                </svg>
            );
    }
}

function MenuBadge({ icon, active }: { icon: string; active?: boolean }) {
    return (
        <span
            className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                active
                    ? 'bg-sky-500/20 text-sky-700 dark:text-sky-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
            }`}
        >
            <MenuIcon icon={icon} />
        </span>
    );
}

export default function AppLayout({ title, children }: AppLayoutProps) {
    const { auth, navigation, name, status, errors } = usePage<SharedProps>().props;
    const { theme, toggleTheme } = useTheme();
    const currentPath = typeof window !== 'undefined' ? window.location.pathname : '';
    const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    useEffect(() => {
        const errorEntries = errors ? Object.values(errors).filter(Boolean) : [];
        if (errorEntries.length > 0) {
            setToast({ type: 'error', message: String(errorEntries[0]) });
            return;
        }
        if (status) {
            setToast({ type: 'success', message: status });
        }
    }, [status, errors]);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);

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
                                JagaServer
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Read-Only Observability
                            </div>
                        </div>
                        <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-700 dark:text-sky-300">
                            WIB
                        </span>
                    </div>

                    <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
                        {navigation.map((item: NavMenuItem) => {
                            const active =
                                currentPath === item.href ||
                                (item.href !== '/dashboard' && currentPath.startsWith(`${item.href}/`));

                            return (
                                <Link
                                    key={item.id}
                                    href={item.href}
                                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                                        active
                                            ? 'bg-sky-500/15 text-sky-700 ring-1 ring-sky-500/30 dark:text-sky-300'
                                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
                                    }`}
                                >
                                    <MenuBadge icon={item.icon} active={active} />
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

            {toast && (
                <div
                    role="alert"
                    className={`fixed right-5 top-5 z-50 flex max-w-sm items-start gap-3 rounded-xl border px-4 py-3.5 shadow-xl backdrop-blur transition-all ${
                        toast.type === 'success'
                            ? 'border-emerald-500/40 bg-white/95 text-emerald-800 dark:bg-slate-900/95 dark:text-emerald-200'
                            : 'border-rose-500/40 bg-white/95 text-rose-800 dark:bg-slate-900/95 dark:text-rose-200'
                    }`}
                >
                    <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                            toast.type === 'success' ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                    >
                        {toast.type === 'success' ? '✓' : '!'}
                    </span>
                    <div className="flex-1 text-sm font-medium">{toast.message}</div>
                    <button
                        type="button"
                        onClick={() => setToast(null)}
                        aria-label="Tutup notifikasi"
                        className="text-xs opacity-60 hover:opacity-100"
                    >
                        ✕
                    </button>
                </div>
            )}
        </div>
    );
}
