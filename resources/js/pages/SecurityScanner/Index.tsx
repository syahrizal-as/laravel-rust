import { useForm } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { IpGeoBadge, type GeoIpInfo } from '../../components/IpGeoBadge';
import { GaugeRing } from '../../components/TelemetryCharts';
import AppLayout from '../../layouts/AppLayout';

interface DiscoveredDomainOption {
    domain: string;
    server_label: string;
    source: string;
}

interface SecurityFinding {
    layer: string;
    severity: string;
    title: string;
    evidence: string;
    remediation: string;
    steps: string[];
}

interface LayerSummary {
    layer: string;
    label: string;
    score: number;
    status: string;
    summary: string;
}

interface SecurityScanReport {
    domain: string;
    resolved_ip: string | null;
    server_location: GeoIpInfo | null;
    score: number;
    band: string;
    duration_ms: number;
    scanned_at: string;
    layers: LayerSummary[];
    findings: SecurityFinding[];
    detected_libraries: string[];
}

interface SecurityScannerProps {
    discoveredDomains: DiscoveredDomainOption[];
    scanResult: SecurityScanReport | null;
}

export default function SecurityScannerIndex({ discoveredDomains, scanResult }: SecurityScannerProps) {
    const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
    const { data, setData, post, processing, errors } = useForm({
        domain: scanResult?.domain ?? discoveredDomains[0]?.domain ?? '',
        authorized: true,
    });

    const submitScan = (e: FormEvent) => {
        e.preventDefault();
        post('/admin/security-scanner/scan', { preserveScroll: true });
    };

    const copyFix = (idx: number, text: string) => {
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
            void navigator.clipboard.writeText(text);
            setCopiedIdx(idx);
            setTimeout(() => setCopiedIdx(null), 1500);
        }
    };

    const critCount = scanResult?.findings.filter((f) => f.severity === 'critical').length ?? 0;
    const highCount = scanResult?.findings.filter((f) => f.severity === 'high').length ?? 0;
    const medCount = scanResult?.findings.filter((f) => f.severity === 'medium').length ?? 0;
    const lowCount = scanResult?.findings.filter((f) => f.severity === 'low').length ?? 0;

    return (
        <AppLayout title="Security Posture Scanner">
            <div className="space-y-6">
                <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                                6-Layer Domain Security Posture Scan
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Read-only external inspection (TLS, Headers & Cookies, DNS SPF/DMARC/CAA, Sensitive
                                Files, Mixed Content, Frontend Libraries).
                            </p>
                        </div>
                        <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-sky-700 dark:text-sky-300">
                            GET/HEAD · Range 1 KB
                        </span>
                    </div>

                    <form onSubmit={submitScan} className="space-y-4">
                        <div className="flex flex-wrap gap-3">
                            <input
                                type="text"
                                required
                                value={data.domain}
                                onChange={(e) => setData('domain', e.target.value)}
                                placeholder="e.g. eap.ekauto.id"
                                className="min-w-[260px] flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            <button
                                type="submit"
                                disabled={processing}
                                className="rounded-lg bg-sky-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-sky-600 disabled:opacity-50"
                            >
                                {processing ? 'Scanning 6 Layers...' : 'Run 6-Layer Scan'}
                            </button>
                        </div>
                        {errors.domain && <p className="text-xs text-rose-500">{errors.domain}</p>}

                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <input
                                type="checkbox"
                                checked={data.authorized}
                                onChange={(e) => setData('authorized', e.target.checked)}
                                className="rounded border-slate-300 text-sky-500 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                            />
                            Saya memiliki atau berwenang memindai domain ini (setiap scan dicatat di Audit Log).
                        </label>
                        {errors.authorized && <p className="text-xs text-rose-500">{errors.authorized}</p>}
                    </form>

                    {discoveredDomains.length > 0 && (
                        <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                            <div className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                                Quick Select from Monitored Servers ({discoveredDomains.length} domains):
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {discoveredDomains.map((item) => (
                                    <button
                                        key={item.domain}
                                        type="button"
                                        onClick={() => setData('domain', item.domain)}
                                        className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition ${
                                            data.domain === item.domain
                                                ? 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-500/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                        }`}
                                        title={`${item.server_label} (${item.source})`}
                                    >
                                        {item.domain}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </section>

                {scanResult && (
                    <div className="space-y-6">
                        <section className="grid gap-4 lg:grid-cols-12">
                            <div className="lg:col-span-4">
                                <GaugeRing
                                    label={`Score · ${scanResult.band}`}
                                    percent={scanResult.score}
                                    detail={`${scanResult.score} / 100 · ${scanResult.duration_ms} ms`}
                                    higherIsBetter
                                />
                            </div>
                            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none lg:col-span-8">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <div className="font-mono text-[11px] uppercase tracking-wider text-sky-600 dark:text-sky-400">
                                            Target Scan Report
                                        </div>
                                        <h3 className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white">
                                            {scanResult.domain}
                                        </h3>
                                        {scanResult.resolved_ip && (
                                            <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 dark:text-slate-300">
                                                <span>IP: {scanResult.resolved_ip}</span>
                                                {scanResult.server_location && (
                                                    <>
                                                        <IpGeoBadge geo={scanResult.server_location} showCountryName />
                                                        {scanResult.server_location.isp && (
                                                            <span className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                                                                · {scanResult.server_location.isp}
                                                            </span>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                                        <span className="rounded bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-700 dark:text-rose-300">
                                            {critCount} critical
                                        </span>
                                        <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                                            {highCount} high
                                        </span>
                                        <span className="rounded bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                                            {medCount} medium
                                        </span>
                                        <span className="rounded bg-slate-200 px-2 py-0.5 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                            {lowCount} low
                                        </span>
                                    </div>
                                </div>

                                <div className="mt-4 grid gap-3 border-t border-slate-200 pt-4 text-xs sm:grid-cols-3 dark:border-slate-800">
                                    <div>
                                        <div className="text-slate-500 dark:text-slate-400">Status & Band</div>
                                        <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                                            {scanResult.band}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="text-slate-500 dark:text-slate-400">Duration</div>
                                        <div className="mt-0.5 font-mono text-slate-900 dark:text-white">
                                            {scanResult.duration_ms} ms (6/6 layers)
                                        </div>
                                    </div>
                                    <div>
                                        <div className="text-slate-500 dark:text-slate-400">Detected Libraries</div>
                                        <div className="mt-0.5 font-mono text-slate-900 dark:text-white">
                                            {scanResult.detected_libraries.length > 0
                                                ? scanResult.detected_libraries.join(', ')
                                                : 'None detected'}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <h3 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">
                                Ringkasan 6 Lapis
                            </h3>
                            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                                {scanResult.layers.map((layer) => (
                                    <div
                                        key={layer.layer}
                                        className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                                    >
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="font-semibold text-slate-900 dark:text-white">
                                                {layer.label}
                                            </span>
                                            <span className="font-mono font-semibold text-sky-600 dark:text-sky-300">
                                                {layer.score}
                                            </span>
                                        </div>
                                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                            <div
                                                className={`h-full rounded-full ${
                                                    layer.score >= 90
                                                        ? 'bg-emerald-500'
                                                        : layer.score >= 70
                                                          ? 'bg-amber-500'
                                                          : 'bg-rose-500'
                                                }`}
                                                style={{ width: `${layer.score}%` }}
                                            />
                                        </div>
                                        <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                            {layer.summary}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </section>

                        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
                            <h3 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">
                                Findings & Actionable Remediations ({scanResult.findings.length})
                            </h3>
                            {scanResult.findings.length === 0 ? (
                                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                                    No security posture issues detected across all 6 layers.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    {scanResult.findings.map((f, idx) => (
                                        <div
                                            key={`${f.layer}-${f.title}-${idx}`}
                                            className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                                        >
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                                            f.severity === 'critical'
                                                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                                                : f.severity === 'high'
                                                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                                                  : f.severity === 'medium'
                                                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                                                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                                        }`}
                                                    >
                                                        {f.severity}
                                                    </span>
                                                    <span className="font-mono text-[11px] text-slate-400">
                                                        [{f.layer}]
                                                    </span>
                                                    <span className="font-semibold text-slate-900 dark:text-white">
                                                        {f.title}
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => copyFix(idx, f.remediation)}
                                                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                                >
                                                    {copiedIdx === idx ? '✓ Copied' : 'Copy Fix'}
                                                </button>
                                            </div>
                                            <div className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                                Evidence: {f.evidence}
                                            </div>
                                            <div className="mt-1 font-mono text-[11px] text-sky-600 dark:text-sky-300">
                                                Fix: {f.remediation}
                                            </div>
                                            {f.steps && f.steps.length > 0 && (
                                                <div className="mt-3 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                                                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                                        Langkah Perbaikan (Step-by-Step):
                                                    </div>
                                                    <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[11px] text-slate-600 dark:text-slate-300">
                                                        {f.steps.map((step, sIdx) => (
                                                            <li key={sIdx}>{step}</li>
                                                        ))}
                                                    </ol>
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    </div>
                )}
            </div>
        </AppLayout>
    );
}
