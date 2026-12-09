import { Head, Link, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { AreaTrendChart, GaugeRing } from '../components/TelemetryCharts';
import { type ThreatHuntingData, ThreatHuntingView } from '../components/ThreatHuntingView';
import { useTheme } from '../hooks/useTheme';
import type { SharedProps } from '../types';

const SIX_LAYERS = [
    {
        num: '01',
        title: 'TLS & HTTPS',
        desc: 'Cek masa berlaku sertifikat, HSTS (Strict-Transport-Security), dan redirect otomatis HTTP ke HTTPS.',
    },
    {
        num: '02',
        title: 'Security Headers & Cookies',
        desc: 'Validasi CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, serta flag Secure/HttpOnly/SameSite.',
    },
    {
        num: '03',
        title: 'DNS Posture (SPF, DMARC, CAA)',
        desc: 'Periksa proteksi spoofing email (SPF & DMARC) serta pembatasan penerbit sertifikat (CAA record).',
    },
    {
        num: '04',
        title: 'Sensitive Files (Range 1 KB)',
        desc: 'Deteksi non-destruktif /.env, /.git/config, /storage/logs/laravel.log, /phpinfo.php, dan backup SQL yang bocor ke publik.',
    },
    {
        num: '05',
        title: 'Mixed Content',
        desc: 'Pindai HTML utama untuk menemukan script, stylesheet, atau gambar yang masih dimuat lewat http://.',
    },
    {
        num: '06',
        title: 'Frontend Libraries',
        desc: 'Identifikasi library frontend (jQuery, Bootstrap, Vue, React, Angular, Lodash) yang terdeteksi di halaman.',
    },
];

const SAMPLE_LAYERS = [
    { label: 'TLS & HTTPS', score: 92 },
    { label: 'Headers & Cookies', score: 68 },
    { label: 'DNS (SPF / DMARC / CAA)', score: 75 },
    { label: 'Sensitive Files', score: 25 },
    { label: 'Mixed Content', score: 95 },
    { label: 'Frontend Libraries', score: 85 },
];

const SAMPLE_SCORE_HISTORY = [54, 58, 62, 62, 74, 81, 88, 92];
const SAMPLE_SCORE_LABELS = [
    '2026-11-29T10:00:00+07:00',
    '2026-11-30T10:00:00+07:00',
    '2026-12-01T10:00:00+07:00',
    '2026-12-02T10:00:00+07:00',
    '2026-12-03T10:00:00+07:00',
    '2026-12-04T10:00:00+07:00',
    '2026-12-05T10:00:00+07:00',
    '2026-12-06T10:00:00+07:00',
];

const SAMPLE_FINDINGS = [
    {
        severity: 'CRITICAL',
        layer: 'sensitive_files',
        title: '.env dapat diunduh publik',
        evidence: 'GET https://portal-internal.contoh.id/.env -> 200 (Range 0-1023, mengandung APP_KEY=)',
        remediation: 'location ~ /\\.(?!well-known) { deny all; }',
    },
    {
        severity: 'HIGH',
        layer: 'headers',
        title: 'Cookie sesi tanpa flag HttpOnly & Secure',
        evidence: 'Set-Cookie: session=... tidak menyertakan ; Secure; HttpOnly',
        remediation: 'SESSION_SECURE_COOKIE=true',
    },
    {
        severity: 'MEDIUM',
        layer: 'dns',
        title: 'DMARC record belum terpasang',
        evidence: 'Tidak ditemukan TXT v=DMARC1 pada _dmarc.portal-internal.contoh.id',
        remediation: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@contoh.id',
    },
];

export default function SecurityPosture({ threatHunting }: { threatHunting?: ThreatHuntingData | null }) {
    const { auth } = usePage<SharedProps>().props;
    const { theme, toggleTheme } = useTheme();
    const [domainInput, setDomainInput] = useState('portal-internal.contoh.id');
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    if (threatHunting) {
        return <ThreatHuntingView data={threatHunting} />;
    }

    const copyText = (key: string, text: string) => {
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
            void navigator.clipboard.writeText(text);
            setCopiedKey(key);
            setTimeout(() => setCopiedKey(null), 1500);
        }
    };

    const cleanDomain = domainInput.trim().toLowerCase() || 'contoh.id';
    const txtRecord = `_jagaserver-verify.${cleanDomain} TXT "js_verify_94f2a8c1e7"`;

    return (
        <div className="min-h-screen bg-[#F7F9FC] text-slate-900 antialiased transition-colors dark:bg-slate-950 dark:text-slate-100">
            <Head title="Security Posture Scanner — JagaServer" />

            <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
                    <div className="flex items-center gap-3">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-sky-500 font-mono text-xs font-bold text-white">
                            JS
                        </span>
                        <div>
                            <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                                JagaServer
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Security Posture Scanner
                            </div>
                        </div>
                    </div>

                    <nav
                        className="hidden items-center gap-6 text-xs font-medium md:flex"
                        aria-label="Public navigation"
                    >
                        <Link
                            href="/"
                            className="text-slate-500 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                        >
                            Server Monitoring
                        </Link>
                        <Link href="/security-posture" className="font-semibold text-sky-600 dark:text-sky-400">
                            Security Posture
                        </Link>
                        <a
                            href="#enam-lapis"
                            className="text-slate-500 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                        >
                            6 Lapis
                        </a>
                        <a
                            href="#contoh-laporan"
                            className="text-slate-500 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                        >
                            Contoh Laporan
                        </a>
                    </nav>

                    <div className="flex items-center gap-2.5">
                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label="Toggle dark mode"
                            className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
                        </button>
                        <Link
                            href={auth ? '/admin/security-scanner' : '/login'}
                            className="rounded-md bg-sky-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-600"
                        >
                            {auth ? 'Buka Live Scanner →' : 'Operator Sign In'}
                        </Link>
                    </div>
                </div>
            </header>

            <main>
                <section className="border-b border-slate-200 bg-[#F7F9FC] py-16 dark:border-slate-800 dark:bg-slate-950">
                    <div className="mx-auto flex max-w-6xl flex-col items-center gap-7 px-6 text-center">
                        <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-4 py-1.5 font-mono text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                            <span className="h-2 w-2 rounded-full bg-sky-500" />
                            Non-eksploitasi · Hanya GET/HEAD maks. 1 KB · Kepatuhan UU ITE Pasal 30
                        </div>

                        <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-5xl">
                            Periksa postur keamanan domain milik sendiri dari luar, tanpa eksploitasi.
                        </h1>

                        <p className="max-w-2xl text-base leading-relaxed text-slate-600 dark:text-slate-400">
                            Dapatkan skor postur 0–100, bukti request/response yang dapat diverifikasi, dan konfigurasi
                            perbaikan siap tempel dalam hitungan menit.
                        </p>

                        <div className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-4 text-left shadow-sm dark:border-slate-800 dark:bg-slate-900/80 dark:shadow-none">
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                <input
                                    type="text"
                                    value={domainInput}
                                    onChange={(e) => setDomainInput(e.target.value)}
                                    placeholder="contoh.id"
                                    className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                                />
                                <Link
                                    href={auth ? '/admin/security-scanner' : '/login'}
                                    className="inline-flex items-center justify-center rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-600"
                                >
                                    {auth ? 'Jalankan Scan Live' : 'Masuk untuk Scan'}
                                </Link>
                                <a
                                    href="#contoh-laporan"
                                    className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                >
                                    Lihat laporan
                                </a>
                            </div>

                            <div className="mt-3 flex flex-col justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-950">
                                <div className="min-w-0">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        Record DNS TXT Verifikasi
                                    </div>
                                    <code className="block break-all font-mono text-xs text-sky-700 dark:text-sky-300">
                                        {txtRecord}
                                    </code>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => copyText('txt', txtRecord)}
                                    className="self-start rounded border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 sm:self-center dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                >
                                    {copiedKey === 'txt' ? '✓ Tersalin' : 'Salin'}
                                </button>
                            </div>
                        </div>
                    </div>
                </section>

                <section id="enam-lapis" className="mx-auto max-w-6xl px-6 py-14">
                    <div className="mb-8">
                        <div className="font-mono text-xs font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                            6 Lapis Pemeriksaan
                        </div>
                        <h2 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white">
                            Audit Menyeluruh dari TLS hingga Library Frontend
                        </h2>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {SIX_LAYERS.map((layer) => (
                            <div
                                key={layer.num}
                                className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none"
                            >
                                <div className="font-mono text-xs font-semibold text-sky-600 dark:text-sky-400">
                                    LAPIS {layer.num}
                                </div>
                                <h3 className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                                    {layer.title}
                                </h3>
                                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                                    {layer.desc}
                                </p>
                            </div>
                        ))}
                    </div>
                </section>

                <section id="contoh-laporan" className="mx-auto max-w-6xl px-6 pb-16">
                    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                            <div>
                                <div className="font-mono text-[11px] uppercase tracking-wider text-sky-600 dark:text-sky-400">
                                    Preview Laporan & Grafik Skor
                                </div>
                                <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">
                                    {cleanDomain} — Skor 62 · Berisiko
                                </h2>
                            </div>
                            <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                                1 critical · 1 high · 1 medium
                            </span>
                        </div>

                        <div className="mt-6 grid gap-6 lg:grid-cols-12">
                            <div className="lg:col-span-4">
                                <GaugeRing
                                    label="Posture Score"
                                    percent={62}
                                    detail="Berisiko · 6/6 lapis"
                                    higherIsBetter
                                />
                            </div>
                            <div className="lg:col-span-8">
                                <AreaTrendChart
                                    title="Posture Score Progression"
                                    subtitle="Perbandingan skor antar scan setelah perbaikan konfigurasi"
                                    values={SAMPLE_SCORE_HISTORY}
                                    labels={SAMPLE_SCORE_LABELS}
                                    color="sky"
                                    maxScale={100}
                                />
                            </div>
                        </div>

                        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {SAMPLE_LAYERS.map((l) => (
                                <div
                                    key={l.label}
                                    className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60"
                                >
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="font-medium text-slate-800 dark:text-slate-200">
                                            {l.label}
                                        </span>
                                        <span className="font-mono font-semibold text-sky-600 dark:text-sky-300">
                                            {l.score}
                                        </span>
                                    </div>
                                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                        <div
                                            className={`h-full rounded-full ${
                                                l.score >= 90
                                                    ? 'bg-emerald-500'
                                                    : l.score >= 70
                                                      ? 'bg-amber-500'
                                                      : 'bg-rose-500'
                                            }`}
                                            style={{ width: `${l.score}%` }}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="mt-6 space-y-3">
                            {SAMPLE_FINDINGS.map((f, idx) => (
                                <div
                                    key={f.title}
                                    className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span
                                                className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                                    f.severity === 'CRITICAL'
                                                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                                        : f.severity === 'HIGH'
                                                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                                }`}
                                            >
                                                {f.severity}
                                            </span>
                                            <span className="font-semibold text-slate-900 dark:text-white">
                                                {f.title}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => copyText(`fix-${idx}`, f.remediation)}
                                            className="rounded border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                        >
                                            {copiedKey === `fix-${idx}` ? '✓ Tersalin' : 'Salin Perbaikan'}
                                        </button>
                                    </div>
                                    <div className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                        Bukti: {f.evidence}
                                    </div>
                                    <div className="mt-1 font-mono text-[11px] text-sky-600 dark:text-sky-300">
                                        Perbaikan: {f.remediation}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>
            </main>
        </div>
    );
}
