import { Head, useForm } from '@inertiajs/react';
import type { FormEvent } from 'react';
import { useTheme } from '../../hooks/useTheme';

export default function Login() {
    const { theme, toggleTheme } = useTheme();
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
        <div className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
            <Head title="Sign In — Hermes Sentinel" />

            <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle dark mode"
                className="absolute right-6 top-6 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
                {theme === 'dark' ? '☀ Light' : '☾ Dark'}
            </button>

            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl dark:border-slate-800 dark:bg-slate-900/90 dark:shadow-2xl">
                <div className="mb-6">
                    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        Internal Observability Platform
                    </div>
                    <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                        Hermes Sentinel
                    </h1>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                        Sign in with your invited operator account. Public registration is disabled.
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
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500"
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
                        <input
                            id="password"
                            type="password"
                            autoComplete="current-password"
                            required
                            value={data.password}
                            onChange={(e) => setData('password', e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500"
                            placeholder="••••••••"
                        />
                        {errors.password && (
                            <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{errors.password}</p>
                        )}
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <input
                            type="checkbox"
                            checked={data.remember}
                            onChange={(e) => setData('remember', e.target.checked)}
                            className="rounded border-slate-300 bg-white text-emerald-600 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-950"
                        />
                        Keep session active
                    </label>

                    <button
                        type="submit"
                        disabled={processing}
                        className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                    >
                        {processing ? 'Signing in...' : 'Sign in'}
                    </button>
                </form>
            </div>
        </div>
    );
}
