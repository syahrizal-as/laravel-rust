import { Head, Link, usePage } from '@inertiajs/react';
import { type ReactNode, useEffect, useState } from 'react';
import { LogoMark } from '../components/Logo';
import { LogoutDialog, LogoutIcon } from '../components/LogoutDialog';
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

const MENU_COLORS: Record<string, string> = {
    'layout-dashboard': 'from-sky-400 to-blue-600',
    server: 'from-indigo-400 to-violet-600',
    'bell-ring': 'from-amber-400 to-orange-600',
    'file-bar-chart': 'from-emerald-400 to-teal-600',
    'shield-alert': 'from-rose-400 to-red-600',
    'shield-check': 'from-cyan-400 to-sky-600',
    'key-round': 'from-fuchsia-400 to-purple-600',
};

function MenuBadge({ icon }: { icon: string }) {
    return (
        <span
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm shadow-black/30 ${
                MENU_COLORS[icon] ?? 'from-slate-400 to-slate-600'
            }`}
        >
            <MenuIcon icon={icon} />
        </span>
    );
}

function initials(name: string): string {
    const words = name.trim().split(/\s+/);
    return [words[0], words.length > 1 ? words[words.length - 1] : ''].map((word) => word.charAt(0)).join('');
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

    const [confirmingLogout, setConfirmingLogout] = useState(false);

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
            <Head title={`${title} — ${name}`} />

            <div className="flex min-h-screen">
                <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col overflow-hidden bg-gradient-to-b from-slate-900 via-slate-900 to-indigo-950 text-slate-300 dark:border-r dark:border-slate-800">
                    <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgb(148_163_184/0.16)_1px,transparent_1px)] mask-[linear-gradient(to_bottom,transparent_35%,black)] bg-size-[18px_18px]"
                    />
                    <div
                        aria-hidden
                        className="pointer-events-none absolute -top-24 -left-16 h-56 w-56 rounded-full bg-sky-500/25 blur-3xl"
                    />

                    <Link href="/dashboard" className="relative flex h-16 shrink-0 items-center gap-3 px-4">
                        <LogoMark />
                        <span>
                            <span className="block text-base font-semibold tracking-tight text-white">
                                Jaga<span className="text-sky-400">Server</span>
                            </span>
                            <span className="block text-[11px] text-slate-400">Read-Only Observability</span>
                        </span>
                    </Link>

                    <nav className="relative flex-1 space-y-1 overflow-y-auto p-3" aria-label="Main navigation">
                        {navigation.map((item: NavMenuItem) => {
                            const active =
                                currentPath === item.href ||
                                (item.href !== '/dashboard' && currentPath.startsWith(`${item.href}/`));

                            return (
                                <Link
                                    key={item.id}
                                    href={item.href}
                                    aria-current={active ? 'page' : undefined}
                                    className={`relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                                        active
                                            ? 'bg-white/10 text-white ring-1 ring-white/15 before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-r-full before:bg-sky-400'
                                            : 'text-slate-300 hover:bg-white/5 hover:text-white'
                                    }`}
                                >
                                    <MenuBadge icon={item.icon} />
                                    <span>{item.title}</span>
                                </Link>
                            );
                        })}
                    </nav>

                    {auth && (
                        <div className="relative m-3 flex items-center gap-3 rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
                            <span
                                aria-hidden
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-indigo-600 text-xs font-semibold text-white uppercase"
                            >
                                {initials(auth.user.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-medium text-white">{auth.user.name}</div>
                                <div className="truncate text-[11px] text-slate-400" title={auth.user.email}>
                                    {auth.user.email}
                                </div>
                                <div className="mt-1 flex flex-wrap gap-1">
                                    {auth.roles.map((role) => (
                                        <span
                                            key={role}
                                            className="rounded bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-amber-300 uppercase"
                                        >
                                            {role}
                                        </span>
                                    ))}
                                </div>
                            </div>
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
                            {auth && (
                                <button
                                    type="button"
                                    onClick={() => setConfirmingLogout(true)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-500/50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
                                >
                                    <LogoutIcon className="h-3.5 w-3.5" />
                                    Logout
                                </button>
                            )}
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

            {confirmingLogout && <LogoutDialog onClose={() => setConfirmingLogout(false)} />}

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
