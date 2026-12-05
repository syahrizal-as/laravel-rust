import { Head, Link, usePage } from '@inertiajs/react';
import { AreaTrendChart, GaugeRing } from '../components/TelemetryCharts';
import { useTheme } from '../hooks/useTheme';
import type { SharedProps } from '../types';

interface Props {
    laravelVersion: string;
}

const PIPELINE_STEPS = [
    {
        step: '01',
        title: 'Scheduled Dispatch (5 Menit)',
        desc: 'Scheduler memicu monitor:dispatch dengan overlap lock, mengambil server berstatus active dan melewati server retired.',
        tag: 'Scheduler · PostgreSQL',
    },
    {
        step: '02',
        title: 'Probes & SSH Read-Only Collector',
        desc: 'Queue worker menjalankan probe HTTP/TLS/TCP serta SSH collector (user sentinel_ro dengan forced command & sudoers sempit).',
        tag: 'Async Worker · StrictHostKey',
    },
    {
        step: '03',
        title: 'Sanitization & Rule Engine',
        desc: 'Output dibersihkan dari secret/token, disimpan immutable ke probe_results, lalu dievaluasi oleh rule deterministik terversi.',
        tag: 'Deterministic · Fail-Closed',
    },
    {
        step: '04',
        title: 'Alert Deduplication & Telegram',
        desc: 'Insiden dikelompokkan via fingerprint SHA256, dikirim ke Telegram sekali per kejadian, dan otomatis resolved saat pulih.',
        tag: 'Idempotent · WIB Timezone',
    },
];

const CAPABILITIES = [
    {
        title: 'Read-Only by Design',
        desc: 'Tidak ada tombol restart, ubah firewall, atau eksekusi shell arbitrer. Remediasi tetap melalui operator dan runbook.',
    },
    {
        title: 'Fail-Closed Telemetry',
        desc: 'Kegagalan SSH atau timeout dicatat eksplisit sebagai UNREACHABLE / AUTH_FAILED, tidak pernah disamarkan menjadi angka nol.',
    },
    {
        title: 'RBAC & Menu Dinamis',
        desc: 'Hak akses Owner, Operator, Viewer, dan Service dikontrol oleh #[policy] backend dengan audit trail append-only.',
    },
];

const SAMPLE_CPU = [0.12, 0.15, 0.18, 0.14, 0.22, 0.31, 0.25, 0.19, 0.18, 0.16, 0.18];
const SAMPLE_RAM = [24.5, 25.1, 26.0, 27.2, 28.0, 27.6, 28.4, 28.1, 27.9, 28.0];
const SAMPLE_SERVERS = [
    { label: 'Sumopod Syahrizaldev', status: 'HEALTHY', cpu: '0.18', ram: '28%', disk: '23%', f2b: 'ACTIVE' },
    { label: 'Ciputat Prod', status: 'WARNING', cpu: '1.42', ram: '81%', disk: '86%', f2b: 'ACTIVE' },
    { label: 'Motoreko Serpong', status: 'UNREACHABLE', cpu: 'N/A', ram: 'N/A', disk: 'N/A', f2b: 'N/A' },
];

export default function Welcome({ laravelVersion }: Props) {
    const { auth } = usePage<SharedProps>().props;
    const { theme, toggleTheme } = useTheme();

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
            <Head title="Hermes Sentinel — Internal Server & Security Monitoring" />

            <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85">
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
                    <div className="flex items-center gap-3">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 font-mono text-xs font-bold text-white">
                            HS
                        </span>
                        <div>
                            <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                                Hermes Sentinel
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Internal Observability Platform
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label="Toggle dark mode"
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
                        </button>
                        {auth ? (
                            <Link
                                href="/dashboard"
                                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
                            >
                                Open Dashboard →
                            </Link>
                        ) : (
                            <Link
                                href="/login"
                                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
                            >
                                Operator Sign In
                            </Link>
                        )}
                    </div>
                </div>
            </header>

            <main>
                <section className="mx-auto max-w-6xl px-6 pb-16 pt-16 md:pt-24">
                    <div className="max-w-3xl">
                        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs font-medium text-emerald-700 dark:text-emerald-300">
                            Laravel for Rust v{laravelVersion} · PostgreSQL · Inertia React
                        </div>
                        <h1 className="mt-6 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-5xl">
                            Satu Sumber Kebenaran untuk Kesehatan & Keamanan Server Anda.
                        </h1>
                        <p className="mt-5 text-base leading-relaxed text-slate-600 dark:text-slate-400 sm:text-lg">
                            Hermes Sentinel memonitor ketersediaan endpoint HTTP/TLS/TCP, metrik host CPU/RAM/Disk,
                            status systemd, OOM events, Fail2ban, dan UFW firewall dalam satu dashboard realtime dan
                            alur alert Telegram yang ter-deduplikasi.
                        </p>

                        <div className="mt-8 flex flex-wrap items-center gap-4">
                            <Link
                                href={auth ? '/dashboard' : '/login'}
                                className="rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500"
                            >
                                {auth ? 'Buka Fleet Dashboard' : 'Masuk ke Console'}
                            </Link>
                            <a
                                href="#how-it-works"
                                className="rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Pelajari Cara Kerja
                            </a>
                        </div>
                    </div>

                    <div className="mt-14 grid gap-4 md:grid-cols-3">
                        {CAPABILITIES.map((cap) => (
                            <div
                                key={cap.title}
                                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none"
                            >
                                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{cap.title}</h2>
                                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                                    {cap.desc}
                                </p>
                            </div>
                        ))}
                    </div>

                    <div className="mt-12 rounded-2xl border border-slate-200 bg-white p-6 shadow-lg dark:border-slate-800 dark:bg-slate-900/60 dark:shadow-none">
                        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
                            <div className="flex items-center gap-2.5">
                                <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                                    Dashboard & Telemetry Preview
                                </span>
                            </div>
                            <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                Sample Data · WIB
                            </span>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-3">
                            <GaugeRing label="Fleet Health" percent={67} detail="2 / 3 healthy" />
                            <GaugeRing label="Memory Used (Sumopod)" percent={28} detail="2135 / 7623 MB" />
                            <GaugeRing label="Root Disk (/)" percent={23} detail="Inodes: 6%" />
                        </div>

                        <div className="mt-5 grid gap-5 lg:grid-cols-2">
                            <AreaTrendChart
                                title="CPU Load (1m) Trend"
                                subtitle="Sample 5-minute SSH collector window"
                                values={SAMPLE_CPU}
                                color="emerald"
                            />
                            <AreaTrendChart
                                title="Memory Utilization (%)"
                                subtitle="Sample RAM usage across active nodes"
                                values={SAMPLE_RAM}
                                unit="%"
                                color="sky"
                                maxScale={100}
                            />
                        </div>

                        <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-slate-200 bg-slate-50 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                        <th className="px-4 py-2.5">Server</th>
                                        <th className="px-4 py-2.5">Status</th>
                                        <th className="px-4 py-2.5">CPU</th>
                                        <th className="px-4 py-2.5">RAM</th>
                                        <th className="px-4 py-2.5">Disk</th>
                                        <th className="px-4 py-2.5">Fail2ban</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                    {SAMPLE_SERVERS.map((srv) => (
                                        <tr key={srv.label}>
                                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">
                                                {srv.label}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono font-semibold">
                                                <span
                                                    className={
                                                        srv.status === 'HEALTHY'
                                                            ? 'text-emerald-600 dark:text-emerald-400'
                                                            : srv.status === 'WARNING'
                                                              ? 'text-amber-600 dark:text-amber-400'
                                                              : 'text-rose-600 dark:text-rose-400'
                                                    }
                                                >
                                                    {srv.status}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                                                {srv.cpu}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                                                {srv.ram}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                                                {srv.disk}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">
                                                {srv.f2b}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </section>

                <section
                    id="how-it-works"
                    className="border-t border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900/40"
                >
                    <div className="mx-auto max-w-6xl px-6">
                        <div className="max-w-2xl">
                            <div className="font-mono text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                                Architecture Flow
                            </div>
                            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                                Bagaimana Hermes Sentinel Bekerja
                            </h2>
                            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                                Seluruh pipeline berjalan deterministik: tidak ada key yang disimpan di database dan
                                setiap perubahan tercatat pada audit log.
                            </p>
                        </div>

                        <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
                            {PIPELINE_STEPS.map((item) => (
                                <div
                                    key={item.step}
                                    className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-950/80"
                                >
                                    <div>
                                        <div className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                            STEP {item.step}
                                        </div>
                                        <h3 className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                                            {item.title}
                                        </h3>
                                        <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                                            {item.desc}
                                        </p>
                                    </div>
                                    <div className="mt-4 border-t border-slate-200 pt-3 font-mono text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                        {item.tag}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                <section className="mx-auto max-w-6xl px-6 py-16">
                    <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="grid gap-8 md:grid-cols-2 md:items-center">
                            <div>
                                <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                                    Hak Akses Terpisah & Aman
                                </h2>
                                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                                    Registrasi publik dinonaktifkan. Setiap pengguna diundang dengan role spesifik dan
                                    menu dashboard menyesuaikan permission secara dinamis.
                                </p>
                            </div>
                            <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                                    <div className="font-semibold text-emerald-600 dark:text-emerald-400">OWNER</div>
                                    <div className="mt-1 text-slate-600 dark:text-slate-400">
                                        Inventory, RBAC, Resolve, Audit Log
                                    </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                                    <div className="font-semibold text-sky-600 dark:text-sky-400">OPERATOR</div>
                                    <div className="mt-1 text-slate-600 dark:text-slate-400">
                                        Triage, Acknowledge, Maintenance
                                    </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                                    <div className="font-semibold text-amber-600 dark:text-amber-400">VIEWER</div>
                                    <div className="mt-1 text-slate-600 dark:text-slate-400">
                                        Read-Only Dashboard & Reports
                                    </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                                    <div className="font-semibold text-slate-600 dark:text-slate-300">SERVICE</div>
                                    <div className="mt-1 text-slate-600 dark:text-slate-400">
                                        Worker & Scheduler Only (No UI Login)
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="border-t border-slate-200 py-6 dark:border-slate-800">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-slate-500 dark:text-slate-400">
                    <div>Hermes Sentinel · Powered by Laravel for Rust v{laravelVersion}</div>
                    <div className="flex items-center gap-4 font-mono">
                        <a href="/health/live" className="hover:text-emerald-500">
                            /health/live
                        </a>
                        <a href="/health/ready" className="hover:text-emerald-500">
                            /health/ready
                        </a>
                    </div>
                </div>
            </footer>
        </div>
    );
}
