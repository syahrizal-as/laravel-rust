import { Link, router } from '@inertiajs/react';
import type { ServerItem } from '../../types';
import { formatObservedWib } from './format';
import type { DomainCardSummary, IngestTokenSummary } from './types';

interface DomainsTabProps {
    server: ServerItem;
    domainSummaries: DomainCardSummary[];
    ingestTokens: IngestTokenSummary[];
    canManage: boolean;
    tokenName: string;
    setTokenName: (name: string) => void;
    creatingToken: boolean;
    setCreatingToken: (creating: boolean) => void;
}

export function DomainsTab(props: DomainsTabProps) {
    const {
        server,
        domainSummaries,
        ingestTokens,
        canManage,
        tokenName,
        setTokenName,
        creatingToken,
        setCreatingToken,
    } = props;

    return (
        <div className="space-y-6">
            {domainSummaries.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                    Belum ada ringkasan log domain (`web_domains`) dari collector server ini. Pasang konfigurasi log
                    vhost &amp; `sentinel-web-domains` di host target untuk mulai mengumpulkan metrik per domain.
                </div>
            ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                    {domainSummaries.map((d) => {
                        const loginOk = (d.loginPaths ?? []).reduce((acc, lp) => acc + (lp.ok ?? 0), 0);
                        const loginFailed = (d.loginPaths ?? []).reduce((acc, lp) => acc + (lp.failed ?? 0), 0);
                        const maxSpark = Math.max(1, ...(d.sparkline24h ?? [0]));
                        return (
                            <div
                                key={d.domain}
                                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70"
                            >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <h3 className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                                {d.domain}
                                            </h3>
                                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                                {d.source}
                                            </span>
                                            {d.parseErrors > 0 && (
                                                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                                    data tidak lengkap ({d.parseErrors})
                                                </span>
                                            )}
                                        </div>
                                        <div className="mt-1 text-[11px] text-slate-400">
                                            Update: {formatObservedWib(d.collectedAt)}
                                        </div>
                                    </div>
                                    <Link
                                        href={`/servers/${server.id}/domains/${encodeURIComponent(d.domain)}`}
                                        className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                                    >
                                        Detail →
                                    </Link>
                                </div>

                                <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                                    <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                        <div className="text-[10px] uppercase text-slate-400">Requests</div>
                                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                            {d.requests}
                                        </div>
                                    </div>
                                    <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                        <div className="text-[10px] uppercase text-slate-400">4xx</div>
                                        <div className="font-mono text-sm font-semibold text-amber-600 dark:text-amber-300">
                                            {d.status4xx}
                                        </div>
                                    </div>
                                    <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                        <div className="text-[10px] uppercase text-slate-400">5xx</div>
                                        <div className="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">
                                            {d.status5xx}
                                        </div>
                                    </div>
                                    <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-950/60">
                                        <div className="text-[10px] uppercase text-slate-400">Login OK/Fail</div>
                                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                            <span className="text-emerald-600 dark:text-emerald-300">{loginOk}</span>/
                                            <span className="text-rose-600 dark:text-rose-400">{loginFailed}</span>
                                        </div>
                                    </div>
                                </div>

                                {d.sparkline24h && d.sparkline24h.length > 0 && (
                                    <div className="mt-3">
                                        <div className="mb-1 text-[10px] uppercase text-slate-400">
                                            Sparkline 24 jam (requests/window)
                                        </div>
                                        <div className="flex h-8 items-end gap-0.5">
                                            {d.sparkline24h.map((val, idx) => (
                                                <div
                                                    key={idx}
                                                    title={`${val} requests`}
                                                    style={{
                                                        height: `${Math.max(10, Math.round((val / maxSpark) * 100))}%`,
                                                    }}
                                                    className="flex-1 rounded-t bg-sky-500/60"
                                                />
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {d.topPaths && d.topPaths.length > 0 && (
                                    <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
                                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                            Top Accessed Paths:
                                        </div>
                                        {d.topPaths.map((tp, idx) => (
                                            <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                                                <span className="truncate font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                                    {tp.path}
                                                </span>
                                                <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                                    {tp.count}×{tp.status_4xx > 0 ? ` · ${tp.status_4xx} 4xx` : ''}
                                                    {tp.status_5xx > 0 ? ` · ${tp.status_5xx} 5xx` : ''}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {d.topErrors && d.topErrors.length > 0 && (
                                    <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
                                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                            Top Errors:
                                        </div>
                                        {d.topErrors.map((err, idx) => (
                                            <div key={idx} className="flex items-start justify-between gap-2 text-xs">
                                                <span className="truncate font-mono text-[11px] text-rose-600 dark:text-rose-300">
                                                    {err.message}
                                                </span>
                                                <span className="shrink-0 rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-600 dark:text-rose-300">
                                                    {err.count}×
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Ingest Tokens (Fase 2 — Event Login &amp; Exception Laravel)
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            Endpoint: <code className="font-mono">POST /api/ingest/events</code> dengan header{' '}
                            <code className="font-mono">X-Jaga-Server: {server.id}</code>,{' '}
                            <code className="font-mono">X-Jaga-Timestamp</code>, dan{' '}
                            <code className="font-mono">
                                X-Jaga-Signature: HMAC_SHA256(sha256(secret), timestamp + &quot;.&quot; + body)
                            </code>
                            .
                        </p>
                    </div>
                </div>

                {canManage && (
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            if (!tokenName.trim() || creatingToken) return;
                            setCreatingToken(true);
                            router.post(
                                `/servers/${server.id}/ingest-tokens`,
                                { name: tokenName.trim() },
                                {
                                    preserveScroll: true,
                                    onSuccess: () => setTokenName(''),
                                    onFinish: () => setCreatingToken(false),
                                },
                            );
                        }}
                        className="mt-4 flex flex-wrap gap-2"
                    >
                        <input
                            type="text"
                            value={tokenName}
                            onChange={(e) => setTokenName(e.target.value)}
                            placeholder="Nama app/token (mis. aqiqahpro-prod)"
                            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <button
                            type="submit"
                            disabled={creatingToken || !tokenName.trim()}
                            className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                        >
                            {creatingToken ? 'Membuat...' : '+ Buat Token Ingest'}
                        </button>
                    </form>
                )}

                <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                        <thead>
                            <tr className="border-b border-slate-200 uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                <th className="py-2 pr-3">Nama</th>
                                <th className="py-2 pr-3">Status</th>
                                <th className="py-2 pr-3">Terakhir Dipakai</th>
                                <th className="py-2 pr-3">Dibuat</th>
                                <th className="py-2 text-right">Aksi</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                            {ingestTokens.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="py-4 text-center text-slate-500">
                                        Belum ada ingest token untuk server ini.
                                    </td>
                                </tr>
                            ) : (
                                ingestTokens.map((tok) => (
                                    <tr key={tok.id}>
                                        <td className="py-2 pr-3 font-mono font-medium">{tok.name}</td>
                                        <td className="py-2 pr-3">
                                            <span
                                                className={`rounded px-2 py-0.5 text-[11px] ${
                                                    tok.revokedAt
                                                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                }`}
                                            >
                                                {tok.revokedAt ? 'Revoked' : 'Active'}
                                            </span>
                                        </td>
                                        <td className="py-2 pr-3 font-mono text-slate-500">
                                            {tok.lastUsedAt ? formatObservedWib(tok.lastUsedAt) : '-'}
                                        </td>
                                        <td className="py-2 pr-3 font-mono text-slate-500">
                                            {formatObservedWib(tok.createdAt)}
                                        </td>
                                        <td className="py-2 text-right">
                                            {!tok.revokedAt && canManage ? (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.delete(`/servers/${server.id}/ingest-tokens/${tok.id}`, {
                                                            preserveScroll: true,
                                                        })
                                                    }
                                                    className="text-rose-600 hover:underline dark:text-rose-400"
                                                >
                                                    Revoke
                                                </button>
                                            ) : (
                                                '-'
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
