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
        desc: 'Tidak ada tombol restart, ubah firewall, atau eksekusi shell arbitrer. Mendukung custom SSH port & manajemen endpoint.',
    },
    {
        title: 'SSH Auth, Fail2ban & GeoIP',
        desc: 'Lacak IP login sukses vs gagal, IP ter-ban Fail2ban, grafik tren serangan, serta negara & ISP asal penyerang.',
    },
    {
        title: 'Domain & Endpoint Discovery',
        desc: 'Auto-discovery domain dari Nginx, Apache, dan Caddyfile beserta monitoring ketersediaan HTTP, TLS, dan TCP.',
    },
    {
        title: 'Weekly Reports & RBAC',
        desc: 'Ringkasan armada 7 hari berbasis grafik, audit log append-only, dan kontrol akses Owner, Operator, serta Viewer.',
    },
];

const SAMPLE_LABELS = [
    '2026-12-06T09:15:00+07:00',
    '2026-12-06T09:20:00+07:00',
    '2026-12-06T09:25:00+07:00',
    '2026-12-06T09:30:00+07:00',
    '2026-12-06T09:35:00+07:00',
    '2026-12-06T09:40:00+07:00',
    '2026-12-06T09:45:00+07:00',
    '2026-12-06T09:50:00+07:00',
    '2026-12-06T09:55:00+07:00',
    '2026-12-06T10:00:00+07:00',
];
const SAMPLE_CPU = [0.12, 0.15, 0.18, 0.14, 0.22, 0.31, 0.25, 0.19, 0.18, 0.16];
const SAMPLE_RAM = [24.5, 25.1, 26.0, 27.2, 28.0, 27.6, 28.4, 28.1, 27.9, 28.0];
const SAMPLE_SSH_FAILED = [6, 8, 12, 9, 15, 18, 14, 11, 13, 18];
const SAMPLE_SERVERS = [
    { label: 'Prod Node A', status: 'HEALTHY', cpu: '0.18', ram: '28%', disk: '23%', f2b: 'ACTIVE' },
    { label: 'Ciputat Prod', status: 'WARNING', cpu: '1.42', ram: '81%', disk: '86%', f2b: 'ACTIVE' },
    { label: 'Motoreko Serpong', status: 'UNREACHABLE', cpu: 'N/A', ram: 'N/A', disk: 'N/A', f2b: 'N/A' },
];

export default function Welcome({ laravelVersion }: Props) {
    const { auth } = usePage<SharedProps>().props;
    const { theme, toggleTheme } = useTheme();

    return (
        <div className="min-h-screen bg-white text-[#171717] antialiased transition-colors dark:bg-[#171717] dark:text-[#ededed]">
            <Head title="JagaServer — Internal Server & Security Monitoring" />

            <header className="sticky top-0 z-20 border-b border-[#ededed] bg-white/90 backdrop-blur dark:border-[#2e2e2e] dark:bg-[#171717]/90">
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
                    <div className="flex items-center gap-3">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-sky-500 font-mono text-xs font-bold text-white">
                            JS
                        </span>
                        <div>
                            <div className="text-sm font-medium tracking-tight text-[#171717] dark:text-white">
                                JagaServer
                            </div>
                            <div className="text-[11px] text-[#707070] dark:text-[#9a9a9a]">
                                Internal Observability Platform
                            </div>
                        </div>
                    </div>

                    <nav
                        className="hidden items-center gap-6 text-xs font-medium md:flex"
                        aria-label="Public navigation"
                    >
                        <Link href="/" className="text-[#0284c7] dark:text-[#38bdf8]">
                            Server Monitoring
                        </Link>
                        <Link
                            href="/security-posture"
                            className="text-[#707070] transition hover:text-[#171717] dark:text-[#9a9a9a] dark:hover:text-white"
                        >
                            Security Posture
                        </Link>
                    </nav>

                    <div className="flex items-center gap-2.5">
                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label="Toggle dark mode"
                            className="rounded-md border border-[#dfdfdf] bg-white px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#fafafa] dark:border-[#2e2e2e] dark:bg-[#1c1c1c] dark:text-[#ededed] dark:hover:bg-[#242424]"
                        >
                            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
                        </button>
                        {auth ? (
                            <Link
                                href="/dashboard"
                                className="rounded-md bg-sky-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-600"
                            >
                                Open Dashboard →
                            </Link>
                        ) : (
                            <Link
                                href="/login"
                                className="rounded-md bg-sky-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-600"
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
                        <div className="inline-flex items-center gap-2 rounded-full border border-[#38bdf8]/35 bg-[#38bdf8]/10 px-3 py-1 font-mono text-xs font-medium text-[#0284c7] dark:text-[#38bdf8]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
                            Laravel for Rust v{laravelVersion} · PostgreSQL · Inertia React
                        </div>
                        <h1 className="mt-6 text-3xl font-medium tracking-[-0.03em] text-[#171717] dark:text-white sm:text-5xl sm:leading-[1.1]">
                            Satu Sumber Kebenaran untuk Kesehatan & Keamanan Server Anda.
                        </h1>
                        <p className="mt-5 text-base leading-relaxed text-[#707070] dark:text-[#9a9a9a] sm:text-lg">
                            JagaServer memonitor ketersediaan endpoint HTTP/TLS/TCP, metrik host CPU/RAM/Disk,
                            auto-discovery domain (Nginx/Apache/Caddy), Fail2ban, SSH Auth IP + GeoIP negara penyerang,
                            serta laporan mingguan dalam satu dashboard realtime.
                        </p>

                        <div className="mt-8 flex flex-wrap items-center gap-3">
                            <Link
                                href={auth ? '/dashboard' : '/login'}
                                className="rounded-md bg-sky-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-600"
                            >
                                {auth ? 'Buka Fleet Dashboard' : 'Masuk ke Console'}
                            </Link>
                            <a
                                href="#how-it-works"
                                className="rounded-md border border-[#dfdfdf] bg-white px-5 py-2.5 text-sm font-medium text-[#171717] transition hover:bg-[#fafafa] dark:border-[#2e2e2e] dark:bg-[#1c1c1c] dark:text-[#ededed] dark:hover:bg-[#242424]"
                            >
                                Pelajari Cara Kerja
                            </a>
                        </div>
                    </div>

                    <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {CAPABILITIES.map((cap) => (
                            <div
                                key={cap.title}
                                className="rounded-xl border border-[#dfdfdf] bg-[#fafafa] p-6 transition hover:border-[#c7c7c7] dark:border-[#2e2e2e] dark:bg-[#1c1c1c] dark:hover:border-[#3e3e3e]"
                            >
                                <h2 className="text-sm font-medium text-[#171717] dark:text-white">{cap.title}</h2>
                                <p className="mt-2 text-sm leading-relaxed text-[#707070] dark:text-[#9a9a9a]">
                                    {cap.desc}
                                </p>
                            </div>
                        ))}
                    </div>

                    <div className="mt-12 rounded-xl border border-[#dfdfdf] bg-white p-6 dark:border-[#2e2e2e] dark:bg-[#1c1c1c]">
                        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-[#ededed] pb-4 dark:border-[#2e2e2e]">
                            <nav
                                className="hidden items-center gap-6 text-xs font-medium md:flex"
                                aria-label="Public navigation"
                            >
                                <Link href="/" className="text-[#0284c7] dark:text-[#38bdf8]">
                                    Server Monitoring
                                </Link>
                                <Link
                                    href="/security-posture"
                                    className="text-[#707070] transition hover:text-[#171717] dark:text-[#9a9a9a] dark:hover:text-white"
                                >
                                    Security Posture
                                </Link>
                            </nav>

                            <div className="flex items-center gap-2.5">
                                <span className="inline-flex h-2 w-2 rounded-full bg-[#38bdf8]" />
                                <span className="text-sm font-medium text-[#171717] dark:text-white">
                                    Dashboard & Telemetry Preview
                                </span>
                            </div>
                            <span className="rounded-full border border-[#dfdfdf] bg-[#fafafa] px-2.5 py-0.5 font-mono text-[11px] text-[#707070] dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#9a9a9a]">
                                Sample Data · WIB
                            </span>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-3">
                            <GaugeRing label="Fleet Health" percent={67} detail="2 / 3 healthy" higherIsBetter />
                            <GaugeRing label="Memory Used (Sumopod)" percent={28} detail="2135 / 7623 MB" />
                            <GaugeRing label="Root Disk (/)" percent={23} detail="Inodes: 6%" />
                        </div>

                        <div className="mt-5 grid gap-5 lg:grid-cols-3">
                            <AreaTrendChart
                                title="CPU Load (1m) Trend"
                                subtitle="Sample 5-minute SSH collector window"
                                values={SAMPLE_CPU}
                                labels={SAMPLE_LABELS}
                                color="emerald"
                            />
                            <AreaTrendChart
                                title="Memory Utilization (%)"
                                subtitle="Sample RAM usage across active nodes"
                                values={SAMPLE_RAM}
                                labels={SAMPLE_LABELS}
                                unit="%"
                                color="sky"
                                maxScale={100}
                            />
                            <AreaTrendChart
                                title="SSH Failed Attempts"
                                subtitle="Detected brute-force attempts & GeoIP"
                                values={SAMPLE_SSH_FAILED}
                                labels={SAMPLE_LABELS}
                                color="amber"
                            />
                        </div>

                        <div className="mt-5 overflow-x-auto rounded-lg border border-[#dfdfdf] dark:border-[#2e2e2e]">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-[#dfdfdf] bg-[#fafafa] uppercase tracking-wider text-[#707070] dark:border-[#2e2e2e] dark:bg-[#171717] dark:text-[#9a9a9a]">
                                        <th className="px-4 py-2.5 font-medium">Server</th>
                                        <th className="px-4 py-2.5 font-medium">Status</th>
                                        <th className="px-4 py-2.5 font-medium">CPU</th>
                                        <th className="px-4 py-2.5 font-medium">RAM</th>
                                        <th className="px-4 py-2.5 font-medium">Disk</th>
                                        <th className="px-4 py-2.5 font-medium">Fail2ban</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#ededed] dark:divide-[#2e2e2e]">
                                    {SAMPLE_SERVERS.map((srv) => (
                                        <tr key={srv.label} className="hover:bg-[#fafafa] dark:hover:bg-[#202020]">
                                            <td className="px-4 py-2.5 font-medium text-[#171717] dark:text-white">
                                                {srv.label}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono font-semibold">
                                                <span
                                                    className={
                                                        srv.status === 'HEALTHY'
                                                            ? 'text-[#0284c7] dark:text-[#38bdf8]'
                                                            : srv.status === 'WARNING'
                                                              ? 'text-amber-600 dark:text-amber-400'
                                                              : 'text-rose-600 dark:text-rose-400'
                                                    }
                                                >
                                                    {srv.status}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-[#707070] dark:text-[#b2b2b2]">
                                                {srv.cpu}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-[#707070] dark:text-[#b2b2b2]">
                                                {srv.ram}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-[#707070] dark:text-[#b2b2b2]">
                                                {srv.disk}
                                            </td>
                                            <td className="px-4 py-2.5 font-mono text-[#707070] dark:text-[#9a9a9a]">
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
                    className="border-t border-[#ededed] bg-[#fafafa] py-16 dark:border-[#2e2e2e] dark:bg-[#1c1c1c]"
                >
                    <div className="mx-auto max-w-6xl px-6">
                        <div className="max-w-2xl">
                            <div className="font-mono text-xs font-medium uppercase tracking-wider text-[#0284c7] dark:text-[#38bdf8]">
                                Architecture Flow
                            </div>
                            <h2 className="mt-2 text-2xl font-medium tracking-[-0.02em] text-[#171717] dark:text-white">
                                Bagaimana JagaServer Bekerja
                            </h2>
                            <p className="mt-2 text-sm text-[#707070] dark:text-[#9a9a9a]">
                                Seluruh pipeline berjalan deterministik: tidak ada key yang disimpan di database dan
                                setiap perubahan tercatat pada audit log.
                            </p>
                        </div>

                        <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
                            {PIPELINE_STEPS.map((item) => (
                                <div
                                    key={item.step}
                                    className="flex flex-col justify-between rounded-xl border border-[#dfdfdf] bg-white p-5 dark:border-[#2e2e2e] dark:bg-[#171717]"
                                >
                                    <div>
                                        <div className="font-mono text-xs font-semibold text-[#0284c7] dark:text-[#38bdf8]">
                                            STEP {item.step}
                                        </div>
                                        <h3 className="mt-2 text-sm font-medium text-[#171717] dark:text-white">
                                            {item.title}
                                        </h3>
                                        <p className="mt-2 text-xs leading-relaxed text-[#707070] dark:text-[#9a9a9a]">
                                            {item.desc}
                                        </p>
                                    </div>
                                    <div className="mt-4 border-t border-[#ededed] pt-3 font-mono text-[11px] text-[#707070] dark:border-[#2e2e2e] dark:text-[#9a9a9a]">
                                        {item.tag}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                <section className="mx-auto max-w-6xl px-6 py-16">
                    <div className="rounded-xl border border-[#dfdfdf] bg-white p-8 dark:border-[#2e2e2e] dark:bg-[#1c1c1c]">
                        <div className="grid gap-8 md:grid-cols-2 md:items-center">
                            <div>
                                <h2 className="text-xl font-medium tracking-[-0.015em] text-[#171717] dark:text-white">
                                    Hak Akses Terpisah & Aman
                                </h2>
                                <p className="mt-2 text-sm text-[#707070] dark:text-[#9a9a9a]">
                                    Registrasi publik dinonaktifkan. Setiap pengguna diundang dengan role spesifik dan
                                    menu dashboard menyesuaikan permission secara dinamis.
                                </p>
                            </div>
                            <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                                <div className="rounded-lg border border-[#dfdfdf] bg-[#fafafa] p-3.5 dark:border-[#2e2e2e] dark:bg-[#171717]">
                                    <div className="font-semibold text-[#0284c7] dark:text-[#38bdf8]">OWNER</div>
                                    <div className="mt-1 text-[#707070] dark:text-[#9a9a9a]">
                                        Inventory, RBAC, Resolve, Audit Log
                                    </div>
                                </div>
                                <div className="rounded-lg border border-[#dfdfdf] bg-[#fafafa] p-3.5 dark:border-[#2e2e2e] dark:bg-[#171717]">
                                    <div className="font-semibold text-sky-600 dark:text-sky-400">OPERATOR</div>
                                    <div className="mt-1 text-[#707070] dark:text-[#9a9a9a]">
                                        Triage, Acknowledge, Maintenance
                                    </div>
                                </div>
                                <div className="rounded-lg border border-[#dfdfdf] bg-[#fafafa] p-3.5 dark:border-[#2e2e2e] dark:bg-[#171717]">
                                    <div className="font-semibold text-amber-600 dark:text-amber-400">VIEWER</div>
                                    <div className="mt-1 text-[#707070] dark:text-[#9a9a9a]">
                                        Read-Only Dashboard & Reports
                                    </div>
                                </div>
                                <div className="rounded-lg border border-[#dfdfdf] bg-[#fafafa] p-3.5 dark:border-[#2e2e2e] dark:bg-[#171717]">
                                    <div className="font-semibold text-[#171717] dark:text-[#ededed]">SERVICE</div>
                                    <div className="mt-1 text-[#707070] dark:text-[#9a9a9a]">
                                        Worker & Scheduler Only (No UI Login)
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="border-t border-[#ededed] py-6 dark:border-[#2e2e2e]">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-[#707070] dark:text-[#9a9a9a]">
                    <div>JagaServer · Powered by Laravel for Rust v{laravelVersion}</div>
                    <div className="flex items-center gap-4 font-mono">
                        <a href="/health/live" className="transition hover:text-[#0284c7] dark:hover:text-[#38bdf8]">
                            /health/live
                        </a>
                        <a href="/health/ready" className="transition hover:text-[#0284c7] dark:hover:text-[#38bdf8]">
                            /health/ready
                        </a>
                    </div>
                </div>
            </footer>
        </div>
    );
}
