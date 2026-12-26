import { Head, useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { LogoMark } from '../../components/Logo';
import { useTheme } from '../../hooks/useTheme';

const HIGHLIGHTS = [
    {
        title: 'Fleet Health & Resource Telemetry',
        description: 'Monitor CPU load, memory, disk usage, and systemd services across all nodes in real time.',
        icon: (
            <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            >
                <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
        ),
    },
    {
        title: 'SSH Security, Fail2ban & GeoIP',
        description:
            'Track brute-force attempts, banned IPs, accepted logins, and attacker country origins automatically.',
        icon: (
            <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            >
                <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                <path d="m9 12 2 2 4-4" />
            </svg>
        ),
    },
    {
        title: 'Domain & Endpoint Availability',
        description: 'Auto-discover Nginx, Apache, and Caddyfile domains alongside HTTP, TLS, and TCP endpoint checks.',
        icon: (
            <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            >
                <circle cx="12" cy="12" r="10" />
                <path d="M2 12h20" />
                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
        ),
    },
    {
        title: 'Weekly Reports & Audit Trail',
        description: '7-day executive summaries, deduplicated alerts, and role-based access control for your ops team.',
        icon: (
            <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            >
                <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
                <path d="M14 2v4a2 2 0 0 0 2 2h4" />
                <path d="M8 18v-2" />
                <path d="M12 18v-4" />
                <path d="M16 18v-6" />
            </svg>
        ),
    },
];

export default function Login() {
    const { theme, toggleTheme } = useTheme();
    const [showPassword, setShowPassword] = useState(false);
    const { data, setData, post, processing, errors } = useForm({
        email: '',
        password: '',
        remember: false,
    });

    const submit = (e: FormEvent) => {
        e.preventDefault();
        post('/login');
    };

    return (
        <div className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
            <Head title="Sign In — JagaServer" />

            <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle dark mode"
                className="absolute right-6 top-6 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
                {theme === 'dark' ? '☀ Light' : '☾ Dark'}
            </button>

            <div className="grid w-full max-w-5xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900/90 dark:shadow-2xl lg:grid-cols-12">
                <div className="flex flex-col justify-between border-b border-slate-200 bg-slate-50/80 p-8 dark:border-slate-800 dark:bg-slate-950/60 lg:col-span-7 lg:border-b-0 lg:border-r lg:p-10">
                    <div>
                        <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-700 dark:text-sky-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                            Read-Only Observability Platform
                        </div>

                        <h1 className="mt-5 flex items-center gap-3 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
                            <LogoMark className="h-11 w-11" />
                            JagaServer
                        </h1>
                        <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                            Centralized infrastructure monitoring and SSH security visibility — built to detect server
                            issues, brute-force attacks, and service downtime without intrusive agents.
                        </p>

                        <div className="mt-8 grid gap-4 sm:grid-cols-2">
                            {HIGHLIGHTS.map((item) => (
                                <div
                                    key={item.title}
                                    className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none"
                                >
                                    <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-300">
                                        {item.icon}
                                    </div>
                                    <h2 className="mt-3 text-xs font-semibold text-slate-900 dark:text-white">
                                        {item.title}
                                    </h2>
                                    <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                                        {item.description}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <span>Invite-only operator access · Zero public registration</span>
                        <span className="font-mono">Asia/Jakarta (WIB)</span>
                    </div>
                </div>

                <div className="flex flex-col justify-center p-8 lg:col-span-5 lg:p-10">
                    <div className="mb-6">
                        <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Operator Sign In</h2>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            Enter your credentials to access the fleet dashboard.
                        </p>
                    </div>

                    <form onSubmit={submit} className="space-y-4">
                        <div>
                            <label
                                htmlFor="email"
                                className="block text-xs font-medium uppercase tracking-wider text-slate-700 dark:text-slate-300"
                            >
                                Email
                            </label>
                            <input
                                id="email"
                                type="email"
                                autoComplete="email"
                                required
                                value={data.email}
                                onChange={(e) => setData('email', e.target.value)}
                                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500"
                                placeholder="owner@hermes.local"
                            />
                            {errors.email && (
                                <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{errors.email}</p>
                            )}
                        </div>

                        <div>
                            <label
                                htmlFor="password"
                                className="block text-xs font-medium uppercase tracking-wider text-slate-700 dark:text-slate-300"
                            >
                                Password
                            </label>
                            <div className="relative mt-1.5">
                                <input
                                    id="password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    required
                                    value={data.password}
                                    onChange={(e) => setData('password', e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-10 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500"
                                    placeholder="••••••••"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                                    title={showPassword ? 'Hide password' : 'Show password'}
                                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 transition hover:text-slate-600 dark:hover:text-slate-200"
                                >
                                    {showPassword ? (
                                        <svg
                                            className="h-4 w-4"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth={2}
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        >
                                            <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                                            <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                                            <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                                            <line x1="2" x2="22" y1="2" y2="22" />
                                        </svg>
                                    ) : (
                                        <svg
                                            className="h-4 w-4"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth={2}
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        >
                                            <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                                            <circle cx="12" cy="12" r="3" />
                                        </svg>
                                    )}
                                </button>
                            </div>
                            {errors.password && (
                                <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{errors.password}</p>
                            )}
                        </div>

                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <input
                                type="checkbox"
                                checked={data.remember}
                                onChange={(e) => setData('remember', e.target.checked)}
                                className="rounded border-slate-300 bg-white text-sky-500 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                            />
                            Keep session active
                        </label>

                        <button
                            type="submit"
                            disabled={processing}
                            className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                        >
                            {processing ? 'Signing in...' : 'Sign in'}
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}
