import { router, useForm, usePage } from '@inertiajs/react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import TablePagination, { usePagination } from './TablePagination';
import type { SharedProps } from '../types';

interface AccessServerItem {
    id: number;
    label: string;
    hostname: string;
    provider: string;
    environment: string;
    has_ssh_secret: boolean;
}

interface AccessRuleItem {
    id: number;
    server_id: number;
    server_label: string;
    ip: string;
    port: number;
    purpose: string | null;
    created_by: number | null;
    creator_name: string;
    creator_email: string;
    created_ip: string;
    expires_at: string;
    revoked_at: string | null;
    status: string;
    notes: string | null;
    created_at: string;
    can_revoke: boolean;
    can_delete?: boolean;
}

interface AccessEventItem {
    id: number;
    rule_id: number | null;
    server_id: number;
    server_label: string;
    action: string;
    ip: string;
    port: number | null;
    result: string;
    output: string | null;
    actor_name: string;
    actor_ip: string | null;
    created_at: string;
}

interface BannedServerIps {
    server_id: number;
    server_label: string;
    hostname: string;
    observed_at: string | null;
    banned_ips: string[];
}

interface DetectedClientIp {
    ip: string;
    source: string;
}

interface ChangeRequestItem {
    id: number;
    kind: string;
    server_id: number;
    server_label: string;
    requester_name: string;
    requester_ip: string;
    payload: {
        ip?: string;
        port?: number;
        ttl?: string;
        reason?: string;
        rule_id?: number;
    };
    status: string;
    expires_at: string;
    result: string | null;
    created_at: string;
    can_decide_inline?: boolean;
}

interface WhitelistItem {
    server_id: number;
    server_label: string;
    number: number;
    port: number;
    proto: string;
    source: string;
    comment: string;
    v6: boolean;
    managed: boolean;
}

interface WhitelistServerError {
    server_id: number;
    server_label: string;
    error: string;
}

export interface AccessFirewallData {
    servers: AccessServerItem[];
    rules: AccessRuleItem[];
    events: AccessEventItem[];
    changeRequests: ChangeRequestItem[];
    bannedByServer: BannedServerIps[];
    whitelist?: WhitelistItem[];
    whitelistErrors?: WhitelistServerError[];
    detectedIp: DetectedClientIp;
    locked: boolean;
    isOwner: boolean;
    currentUserId: number;
}

type ConfirmAction =
    | {
          type: 'allow';
          serverId: number;
          serverLabel: string;
          ip: string;
          port: number;
          ttl: string;
          notes: string;
          needsApproval: boolean;
      }
    | { type: 'revoke'; rule: AccessRuleItem; needsApproval: boolean }
    | { type: 'rules_delete_bulk'; rules: AccessRuleItem[] }
    | { type: 'unban'; serverId: number; serverLabel: string; ip: string }
    | { type: 'cr_decide'; cr: ChangeRequestItem; decision: 'approve' | 'reject' }
    | { type: 'lock' }
    | { type: 'wl_delete_one'; item: WhitelistItem }
    | { type: 'wl_delete_bulk'; items: WhitelistItem[] }
    | { type: 'wl_delete_all'; serverId: number; serverLabel: string; port: number; count: number };

function formatWib(raw: string | null | undefined): string {
    if (!raw) return '-';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return `${parsed.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    })} WIB`;
}

function formatRemainingTtl(expiresAt: string, status: string): string {
    if (status !== 'active') return '-';
    const diffMs = new Date(expiresAt).getTime() - Date.now();
    if (Number.isNaN(diffMs) || diffMs <= 0) return 'Segera expire';
    const totalMinutes = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) return `${days}h ${hours}j`;
    if (hours > 0) return `${hours}j ${minutes}m`;
    return `${minutes}m`;
}

function statusBadge(status: string): string {
    switch (status) {
        case 'active':
        case 'ok':
        case 'applied':
            return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30';
        case 'pending':
        case 'approved':
            return 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30';
        case 'failed':
        case 'rejected':
            return 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30';
        default:
            return 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';
    }
}

export default function AccessFirewallPanel({
    servers,
    rules,
    events,
    changeRequests,
    bannedByServer,
    whitelist = [],
    whitelistErrors = [],
    detectedIp,
    locked,
    isOwner,
    currentUserId,
}: AccessFirewallData) {
    const page = usePage<SharedProps>();
    const flashStatus = page.props.status ?? (page.props.flash as { status?: string } | undefined)?.status;
    const errors = page.props.errors ?? {};

    const firstReadyServer = useMemo(() => servers.find((s) => s.has_ssh_secret)?.id ?? servers[0]?.id ?? 0, [servers]);

    const [serverId, setServerId] = useState<number>(firstReadyServer);
    const [targetIp, setTargetIp] = useState<string>(detectedIp.ip);
    const [port, setPort] = useState<number>(22);
    const [ttl, setTtl] = useState<string>('24h');
    const [notes, setNotes] = useState<string>('');
    const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
    const [lockConfirmation, setLockConfirmation] = useState<string>('');
    const [deleteAllConfirm, setDeleteAllConfirm] = useState<string>('');
    const [wlPortFilter, setWlPortFilter] = useState<string>('3306');
    const [wlServerFilter, setWlServerFilter] = useState<string>('all');
    const [selectedWlKeys, setSelectedWlKeys] = useState<Record<string, boolean>>({});
    const [selectedRuleIds, setSelectedRuleIds] = useState<Record<number, boolean>>({});
    const [whitelistState, setWhitelistState] = useState<WhitelistItem[]>(whitelist);
    const [whitelistErrorsState, setWhitelistErrorsState] = useState<WhitelistServerError[]>(whitelistErrors);
    const [whitelistLoading, setWhitelistLoading] = useState<boolean>(false);
    const [submitting, setSubmitting] = useState<boolean>(false);

    const loadWhitelist = useCallback(async (forceRefresh = false) => {
        setWhitelistLoading(true);
        try {
            const res = await fetch(forceRefresh ? '/access/whitelist?refresh=1' : '/access/whitelist', {
                headers: { Accept: 'application/json' },
                credentials: 'same-origin',
            });
            if (!res.ok) return;
            const json = (await res.json()) as {
                whitelist?: WhitelistItem[];
                whitelistErrors?: WhitelistServerError[];
            };
            if (Array.isArray(json.whitelist)) setWhitelistState(json.whitelist);
            if (Array.isArray(json.whitelistErrors)) setWhitelistErrorsState(json.whitelistErrors);
        } catch {
            // keep previous state on transient network error
        } finally {
            setWhitelistLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadWhitelist(false);
    }, [loadWhitelist]);

    const lockForm = useForm({ confirmation: '' });

    const filteredWhitelist = useMemo(() => {
        return whitelistState.filter((item) => {
            if (wlPortFilter !== 'all' && String(item.port) !== wlPortFilter) return false;
            if (wlServerFilter !== 'all' && String(item.server_id) !== wlServerFilter) return false;
            return true;
        });
    }, [whitelistState, wlPortFilter, wlServerFilter]);

    const uniqueWhitelistIps = useMemo(() => new Set(filteredWhitelist.map((w) => w.source)).size, [filteredWhitelist]);

    const selectedWhitelistItems = useMemo(
        () =>
            filteredWhitelist.filter(
                (w) => w.port === 3306 && selectedWlKeys[`${w.server_id}:${w.number}:${w.port}:${w.source}`],
            ),
        [filteredWhitelist, selectedWlKeys],
    );

    const rulesPagination = usePagination(rules, 10);
    const whitelistPagination = usePagination(filteredWhitelist, 15);
    const bannedPagination = usePagination(bannedByServer, 10);
    const crPagination = usePagination(changeRequests, 10);
    const eventsPagination = usePagination(events, 10);

    const serversBannedMyIp = useMemo(
        () => bannedByServer.filter((s) => s.banned_ips.includes(detectedIp.ip)),
        [bannedByServer, detectedIp.ip],
    );

    const HERMES_IP = '103.153.189.177';
    const effectiveIp = isOwner ? targetIp.trim() || detectedIp.ip : detectedIp.ip;
    const allowNeedsApproval = effectiveIp !== detectedIp.ip || port === 3306 || ttl === '7d';

    function openAllowConfirm(e: FormEvent) {
        e.preventDefault();
        if (locked || !serverId) return;
        const srv = servers.find((s) => s.id === Number(serverId));
        if (!srv) return;
        setConfirm({
            type: 'allow',
            serverId: srv.id,
            serverLabel: srv.label,
            ip: effectiveIp,
            port,
            ttl,
            notes,
            needsApproval: allowNeedsApproval,
        });
    }

    function openAllowHermesConfirm() {
        if (locked || !serverId) return;
        const srv = servers.find((s) => s.id === Number(serverId));
        if (!srv) return;
        setConfirm({
            type: 'allow',
            serverId: srv.id,
            serverLabel: srv.label,
            ip: HERMES_IP,
            port,
            ttl,
            notes: notes.trim() || 'Akses Hermes',
            needsApproval: HERMES_IP !== detectedIp.ip || port === 3306 || ttl === '7d',
        });
    }

    const wlKey = (w: WhitelistItem) => `${w.server_id}:${w.number}:${w.port}:${w.source}`;
    const selectablePageWhitelist = whitelistPagination.paginatedItems.filter((w) => w.port === 3306);
    const selectableAllWhitelist = filteredWhitelist.filter((w) => w.port === 3306);
    const allPageWlSelected =
        selectablePageWhitelist.length > 0 && selectablePageWhitelist.every((w) => Boolean(selectedWlKeys[wlKey(w)]));

    function toggleSelectAllPageWhitelist(checked: boolean) {
        setSelectedWlKeys((prev) => {
            const next = { ...prev };
            for (const item of selectablePageWhitelist) {
                next[wlKey(item)] = checked;
            }
            return next;
        });
    }

    function selectAllFilteredWhitelist() {
        setSelectedWlKeys((prev) => {
            const next = { ...prev };
            for (const item of selectableAllWhitelist) {
                next[wlKey(item)] = true;
            }
            return next;
        });
    }

    function executeConfirm() {
        if (!confirm || submitting) return;
        setSubmitting(true);

        if (confirm.type === 'allow') {
            router.post(
                '/access/rules',
                {
                    server_id: confirm.serverId,
                    port: confirm.port,
                    ttl: confirm.ttl,
                    ip: confirm.ip,
                    notes: confirm.notes,
                },
                {
                    preserveScroll: true,
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                    },
                },
            );
            return;
        }

        if (confirm.type === 'revoke') {
            router.delete(`/access/rules/${confirm.rule.id}`, {
                preserveScroll: true,
                onFinish: () => {
                    setSubmitting(false);
                    setConfirm(null);
                },
            });
            return;
        }

        if (confirm.type === 'unban') {
            router.post(
                '/access/unban',
                {
                    server_id: confirm.serverId,
                    ip: confirm.ip,
                },
                {
                    preserveScroll: true,
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                    },
                },
            );
            return;
        }

        if (confirm.type === 'cr_decide') {
            router.post(
                `/access/change-requests/${confirm.cr.id}/${confirm.decision}`,
                {},
                {
                    preserveScroll: true,
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                    },
                },
            );
            return;
        }

        if (confirm.type === 'lock') {
            lockForm.setData('confirmation', lockConfirmation);
            router.post(
                '/access/lock',
                { confirmation: lockConfirmation },
                {
                    preserveScroll: true,
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                        setLockConfirmation('');
                    },
                },
            );
            return;
        }

        if (confirm.type === 'wl_delete_one') {
            router.post(
                '/access/whitelist/delete',
                {
                    server_id: confirm.item.server_id,
                    rule_number: confirm.item.number,
                    port: confirm.item.port,
                    ip: confirm.item.source,
                },
                {
                    preserveScroll: true,
                    onSuccess: () => {
                        setSelectedWlKeys({});
                        void loadWhitelist(true);
                        router.reload({ only: ['rules', 'events'] });
                    },
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                    },
                },
            );
            return;
        }

        if (confirm.type === 'rules_delete_bulk') {
            router.post(
                '/access/rules/bulk-delete',
                {
                    rule_ids: confirm.rules.map((r) => r.id),
                },
                {
                    preserveScroll: true,
                    onSuccess: () => setSelectedRuleIds({}),
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                    },
                },
            );
            return;
        }

        if (confirm.type === 'wl_delete_bulk') {
            const queue = [...confirm.items].sort((a, b) => b.number - a.number);
            router.post(
                '/access/whitelist/delete-bulk',
                {
                    items: queue.map((it) => ({
                        server_id: it.server_id,
                        rule_number: it.number,
                        port: it.port,
                        ip: it.source,
                    })),
                },
                {
                    preserveScroll: true,
                    onSuccess: () => {
                        setSelectedWlKeys({});
                        void loadWhitelist(true);
                        router.reload({ only: ['rules', 'events'] });
                    },
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                    },
                },
            );
            return;
        }

        if (confirm.type === 'wl_delete_all') {
            router.post(
                '/access/whitelist/delete-all',
                {
                    server_id: confirm.serverId,
                    port: confirm.port,
                    confirm: deleteAllConfirm,
                },
                {
                    preserveScroll: true,
                    onSuccess: () => {
                        setSelectedWlKeys({});
                        void loadWhitelist(true);
                        router.reload({ only: ['rules', 'events'] });
                    },
                    onFinish: () => {
                        setSubmitting(false);
                        setConfirm(null);
                        setDeleteAllConfirm('');
                    },
                },
            );
        }
    }

    return (
        <>
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                            Self-Service Access Control
                        </h1>
                        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            Daftarkan IP Anda sementara ke firewall host target atau unban IP Anda dari Fail2ban.
                        </p>
                    </div>
                    {isOwner && !locked && (
                        <button
                            type="button"
                            onClick={() => setConfirm({ type: 'lock' })}
                            className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm font-medium text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300"
                        >
                            Lock Access Control (Semua Server)
                        </button>
                    )}
                </div>

                {locked && (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
                        <p className="font-semibold">
                            Access control terkunci untuk semua server (
                            {servers.map((s) => s.label).join(', ') || '0 server'}) — buka lewat CLI server
                        </p>
                        <p className="mt-1 text-xs opacity-90">
                            Semua aksi tulis (allow, revoke, unban) dinonaktifkan sementara. Jalankan{' '}
                            <code className="rounded bg-black/10 px-1.5 py-0.5 font-mono dark:bg-white/10">
                                mon-app access:unlock &quot;alasan&quot;
                            </code>{' '}
                            di server untuk membuka kembali.
                        </p>
                    </div>
                )}

                {flashStatus && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
                        {flashStatus}
                    </div>
                )}

                {Object.keys(errors).length > 0 && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
                        {Object.entries(errors).map(([key, msg]) => (
                            <p key={key}>
                                <span className="font-medium">{key}:</span> {msg}
                            </p>
                        ))}
                    </div>
                )}

                <div className="grid gap-6 lg:grid-cols-3">
                    {/* Card: IP Anda */}
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            IP Anda
                        </h2>
                        <div className="mt-3 flex items-center gap-2">
                            <span className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100">
                                {detectedIp.ip}
                            </span>
                            <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-300">
                                sumber: {detectedIp.source}
                            </span>
                        </div>
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                            IP Anda terdeteksi: <span className="font-mono">{detectedIp.ip}</span>. Semua aksi allow
                            &amp; unban otomatis terikat ke IP ini.
                        </p>

                        {serversBannedMyIp.length > 0 ? (
                            <div className="mt-4 space-y-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                                <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                                    IP Anda sedang ter-ban di {serversBannedMyIp.length} server:
                                </p>
                                {serversBannedMyIp.map((srv) => (
                                    <div key={srv.server_id} className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                                            {srv.server_label}
                                        </span>
                                        <button
                                            type="button"
                                            disabled={locked}
                                            onClick={() =>
                                                setConfirm({
                                                    type: 'unban',
                                                    serverId: srv.server_id,
                                                    serverLabel: srv.server_label,
                                                    ip: detectedIp.ip,
                                                })
                                            }
                                            className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                            Unban IP saya
                                        </button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="mt-4 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                                IP Anda tidak tercatat di daftar banned Fail2ban terbaru.
                            </div>
                        )}
                    </div>

                    {/* Card: Izinkan IP saya */}
                    <form
                        onSubmit={openAllowConfirm}
                        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2 dark:border-slate-800 dark:bg-slate-900"
                    >
                        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Izinkan IP Saya (Trusted Firewall Rule)
                        </h2>
                        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                    Server Target
                                </label>
                                <select
                                    value={serverId}
                                    onChange={(e) => setServerId(Number(e.target.value))}
                                    disabled={locked}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                >
                                    {servers.map((s) => (
                                        <option key={s.id} value={s.id} disabled={!s.has_ssh_secret}>
                                            {s.label} ({s.hostname}){s.has_ssh_secret ? '' : ' — no SSH secret'}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                    Target IP {isOwner ? '(Owner bisa ubah)' : '(IP Anda)'}
                                </label>
                                <input
                                    type="text"
                                    value={effectiveIp}
                                    onChange={(e) => setTargetIp(e.target.value)}
                                    disabled={locked || !isOwner}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-900"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                    Port (Whitelist)
                                </label>
                                <select
                                    value={port}
                                    onChange={(e) => setPort(Number(e.target.value))}
                                    disabled={locked}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                >
                                    <option value={22}>22 (SSH)</option>
                                    <option value={3306}>3306 (MySQL — approval)</option>
                                    <option value={3456}>3456 (Custom SSH/App)</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                    Masa Berlaku (TTL)
                                </label>
                                <select
                                    value={ttl}
                                    onChange={(e) => setTtl(e.target.value)}
                                    disabled={locked}
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                >
                                    <option value="1h">1 jam</option>
                                    <option value="24h">24 jam</option>
                                    <option value="7d">7 hari (approval)</option>
                                </select>
                            </div>
                        </div>
                        {allowNeedsApproval && (
                            <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                                Aksi ini memerlukan approval Telegram owner (IP berbeda / port 3306 / TTL 7 hari).
                            </p>
                        )}
                        <div className="mt-4 flex flex-wrap items-end gap-3">
                            <div className="min-w-[220px] flex-1">
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                                    Catatan (opsional)
                                </label>
                                <input
                                    type="text"
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    disabled={locked}
                                    placeholder="Mis. Akses deploy dari rumah"
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={locked || !serverId}
                                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                Izinkan IP saya
                            </button>
                            <button
                                type="button"
                                disabled={locked || !serverId}
                                onClick={openAllowHermesConfirm}
                                className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-sm font-medium text-sky-700 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-sky-300"
                            >
                                Izinkan IP Hermes ({HERMES_IP})
                            </button>
                        </div>
                    </form>
                </div>

                {/* Trusted Rules Table */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Trusted Rules</h2>
                        {!locked &&
                            (() => {
                                const selectedRules = rules.filter((r) => r.can_delete && selectedRuleIds[r.id]);
                                if (selectedRules.length === 0) return null;
                                return (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setConfirm({ type: 'rules_delete_bulk', rules: selectedRules })
                                        }
                                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
                                    >
                                        Hapus Terpilih ({selectedRules.length})
                                    </button>
                                );
                            })()}
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                <tr>
                                    <th className="w-10 px-4 py-3">
                                        {!locked && (
                                            <input
                                                type="checkbox"
                                                aria-label="Pilih semua trusted rules yang bisa dihapus"
                                                checked={(() => {
                                                    const deletable = rulesPagination.paginatedItems.filter(
                                                        (r) => r.can_delete,
                                                    );
                                                    return (
                                                        deletable.length > 0 &&
                                                        deletable.every((r) => Boolean(selectedRuleIds[r.id]))
                                                    );
                                                })()}
                                                onChange={(e) => {
                                                    const deletable = rulesPagination.paginatedItems.filter(
                                                        (r) => r.can_delete,
                                                    );
                                                    setSelectedRuleIds((prev) => {
                                                        const next = { ...prev };
                                                        for (const r of deletable) {
                                                            if (e.target.checked) next[r.id] = true;
                                                            else delete next[r.id];
                                                        }
                                                        return next;
                                                    });
                                                }}
                                                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700"
                                            />
                                        )}
                                    </th>
                                    <th className="px-4 py-3">Server</th>
                                    <th className="px-4 py-3">IP</th>
                                    <th className="px-4 py-3">Port</th>
                                    <th className="px-4 py-3">TTL Tersisa</th>
                                    <th className="px-4 py-3">Kedaluwarsa (WIB)</th>
                                    <th className="px-4 py-3">Status</th>
                                    <th className="px-4 py-3">Dibuat oleh</th>
                                    <th className="px-4 py-3 text-right">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {rules.length === 0 ? (
                                    <tr>
                                        <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                                            Belum ada trusted rule.
                                        </td>
                                    </tr>
                                ) : (
                                    rulesPagination.paginatedItems.map((rule) => (
                                        <tr key={rule.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                                            <td className="px-4 py-3">
                                                {rule.can_delete && !locked ? (
                                                    <input
                                                        type="checkbox"
                                                        checked={Boolean(selectedRuleIds[rule.id])}
                                                        onChange={(e) =>
                                                            setSelectedRuleIds((prev) => {
                                                                const next = { ...prev };
                                                                if (e.target.checked) next[rule.id] = true;
                                                                else delete next[rule.id];
                                                                return next;
                                                            })
                                                        }
                                                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700"
                                                    />
                                                ) : null}
                                            </td>
                                            <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                                                {rule.server_label}
                                            </td>
                                            <td className="px-4 py-3 font-mono text-xs">{rule.ip}</td>
                                            <td className="px-4 py-3 font-mono text-xs">{rule.port}</td>
                                            <td className="px-4 py-3 text-xs">
                                                {formatRemainingTtl(rule.expires_at, rule.status)}
                                            </td>
                                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                                                {formatWib(rule.expires_at)}
                                            </td>
                                            <td className="px-4 py-3">
                                                <span
                                                    className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${statusBadge(
                                                        rule.status,
                                                    )}`}
                                                >
                                                    {rule.status}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-xs">
                                                <div className="font-medium text-slate-800 dark:text-slate-200">
                                                    {rule.creator_name}
                                                </div>
                                                <div className="text-slate-500">{rule.creator_email}</div>
                                            </td>
                                            <td className="px-4 py-3 text-right">
                                                {rule.can_revoke && !locked ? (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setConfirm({
                                                                type: 'revoke',
                                                                rule,
                                                                needsApproval: rule.created_by !== currentUserId,
                                                            })
                                                        }
                                                        className="rounded-md border border-rose-500/40 px-2.5 py-1 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-300"
                                                    >
                                                        Revoke
                                                    </button>
                                                ) : rule.can_delete && !locked ? (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setConfirm({
                                                                type: 'revoke',
                                                                rule,
                                                                needsApproval: false,
                                                            })
                                                        }
                                                        className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                                    >
                                                        Hapus
                                                    </button>
                                                ) : (
                                                    <span className="text-xs text-slate-400">-</span>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={rules.length}
                        page={rulesPagination.page}
                        pageSize={rulesPagination.pageSize}
                        onPageChange={rulesPagination.setPage}
                        onPageSizeChange={rulesPagination.setPageSize}
                    />
                </div>

                {/* Banned Now per Server */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            Banned Sekarang per Server (Snapshot Fail2ban)
                        </h2>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                <tr>
                                    <th className="px-4 py-3">Server</th>
                                    <th className="px-4 py-3">Observasi Terakhir (WIB)</th>
                                    <th className="px-4 py-3">IP Ter-ban</th>
                                    <th className="px-4 py-3 text-right">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {bannedPagination.paginatedItems.map((srv) => {
                                    const hasMine = srv.banned_ips.includes(detectedIp.ip);
                                    return (
                                        <tr key={srv.server_id}>
                                            <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                                                {srv.server_label}
                                                <div className="text-xs font-normal text-slate-500">{srv.hostname}</div>
                                            </td>
                                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                                                {formatWib(srv.observed_at)}
                                            </td>
                                            <td className="px-4 py-3">
                                                {srv.banned_ips.length === 0 ? (
                                                    <span className="text-xs text-slate-400">Tidak ada</span>
                                                ) : (
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {srv.banned_ips.map((ip) => {
                                                            const isMine = ip === detectedIp.ip;
                                                            return (
                                                                <span
                                                                    key={ip}
                                                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs ${
                                                                        isMine
                                                                            ? 'border-rose-500/50 bg-rose-500/15 font-semibold text-rose-700 dark:text-rose-200'
                                                                            : 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                                                    }`}
                                                                >
                                                                    {ip}
                                                                    {isMine && (
                                                                        <span className="rounded bg-rose-600 px-1 text-[10px] text-white">
                                                                            ini IP Anda
                                                                        </span>
                                                                    )}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 text-right">
                                                {hasMine && !locked ? (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setConfirm({
                                                                type: 'unban',
                                                                serverId: srv.server_id,
                                                                serverLabel: srv.server_label,
                                                                ip: detectedIp.ip,
                                                            })
                                                        }
                                                        className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-rose-500"
                                                    >
                                                        Unban IP saya
                                                    </button>
                                                ) : (
                                                    <span className="text-xs text-slate-400">-</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={bannedByServer.length}
                        page={bannedPagination.page}
                        pageSize={bannedPagination.pageSize}
                        onPageChange={bannedPagination.setPage}
                        onPageSizeChange={bannedPagination.setPageSize}
                    />
                </div>

                {/* UFW Whitelist (All ALLOW IN Rules) */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <div>
                            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                                UFW Whitelist (Semua Rule ALLOW IN)
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                {whitelistLoading
                                    ? 'Memuat whitelist dari server...'
                                    : `${filteredWhitelist.length} rule · ${uniqueWhitelistIps} IP unik`}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={whitelistLoading}
                                onClick={() => void loadWhitelist(true)}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                {whitelistLoading ? 'Memuat...' : 'Refresh'}
                            </button>
                            <select
                                value={wlServerFilter}
                                onChange={(e) => {
                                    setWlServerFilter(e.target.value);
                                    whitelistPagination.setPage(1);
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            >
                                <option value="all">Semua Server</option>
                                {servers.map((s) => (
                                    <option key={s.id} value={String(s.id)}>
                                        {s.label}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={wlPortFilter}
                                onChange={(e) => {
                                    setWlPortFilter(e.target.value);
                                    whitelistPagination.setPage(1);
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            >
                                <option value="3306">Port 3306 (MySQL)</option>
                                <option value="all">Semua Port</option>
                                <option value="22">Port 22 (SSH)</option>
                                <option value="80">Port 80</option>
                                <option value="443">Port 443</option>
                            </select>
                            {isOwner && selectableAllWhitelist.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedWhitelistItems.length === selectableAllWhitelist.length) {
                                            setSelectedWlKeys({});
                                        } else {
                                            selectAllFilteredWhitelist();
                                        }
                                    }}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                                >
                                    {selectedWhitelistItems.length === selectableAllWhitelist.length
                                        ? 'Batal pilih semua'
                                        : `Pilih semua (${selectableAllWhitelist.length})`}
                                </button>
                            )}
                            {isOwner && selectedWhitelistItems.length > 0 && (
                                <button
                                    type="button"
                                    disabled={locked}
                                    onClick={() =>
                                        setConfirm({ type: 'wl_delete_bulk', items: selectedWhitelistItems })
                                    }
                                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                                >
                                    Hapus terpilih ({selectedWhitelistItems.length})
                                </button>
                            )}
                            {isOwner &&
                                wlServerFilter !== 'all' &&
                                whitelistState.some(
                                    (w) => String(w.server_id) === wlServerFilter && w.port === 3306,
                                ) && (
                                    <button
                                        type="button"
                                        disabled={locked}
                                        onClick={() => {
                                            const srv = servers.find((s) => String(s.id) === wlServerFilter);
                                            if (!srv) return;
                                            const count = whitelistState.filter(
                                                (w) => w.server_id === srv.id && w.port === 3306,
                                            ).length;
                                            setDeleteAllConfirm('');
                                            setConfirm({
                                                type: 'wl_delete_all',
                                                serverId: srv.id,
                                                serverLabel: srv.label,
                                                port: 3306,
                                                count,
                                            });
                                        }}
                                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                                    >
                                        Hapus semua 3306
                                    </button>
                                )}
                        </div>
                    </div>

                    {whitelistErrorsState.length > 0 && (
                        <div className="border-b border-amber-500/20 bg-amber-500/10 px-5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                            {whitelistErrorsState.map((err) => (
                                <div key={err.server_id}>
                                    • {err.server_label}: {err.error}
                                </div>
                            ))}
                        </div>
                    )}

                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                <tr>
                                    {isOwner && (
                                        <th className="w-8 px-4 py-2.5">
                                            {selectablePageWhitelist.length > 0 && (
                                                <input
                                                    type="checkbox"
                                                    checked={allPageWlSelected}
                                                    onChange={(e) => toggleSelectAllPageWhitelist(e.target.checked)}
                                                    aria-label="Pilih semua rule di halaman ini"
                                                    title="Pilih semua rule 3306 di halaman ini"
                                                />
                                            )}
                                        </th>
                                    )}
                                    <th className="px-4 py-2.5">Server</th>
                                    <th className="px-4 py-2.5">Port</th>
                                    <th className="px-4 py-2.5">Source IP</th>
                                    <th className="px-4 py-2.5">Komentar</th>
                                    <th className="px-4 py-2.5">Jenis</th>
                                    {isOwner && <th className="px-4 py-2.5 text-right">Aksi</th>}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {whitelistPagination.paginatedItems.length === 0 ? (
                                    <tr>
                                        <td colSpan={isOwner ? 7 : 5} className="px-4 py-5 text-center text-slate-500">
                                            Tidak ada rule UFW ALLOW IN untuk filter ini.
                                        </td>
                                    </tr>
                                ) : (
                                    whitelistPagination.paginatedItems.map((item) => {
                                        const key = `${item.server_id}:${item.number}:${item.port}:${item.source}`;
                                        const canDelete = isOwner && item.port === 3306;
                                        return (
                                            <tr key={key}>
                                                {isOwner && (
                                                    <td className="px-4 py-2.5">
                                                        {canDelete && (
                                                            <input
                                                                type="checkbox"
                                                                checked={Boolean(selectedWlKeys[key])}
                                                                onChange={(e) =>
                                                                    setSelectedWlKeys((prev) => ({
                                                                        ...prev,
                                                                        [key]: e.target.checked,
                                                                    }))
                                                                }
                                                            />
                                                        )}
                                                    </td>
                                                )}
                                                <td className="px-4 py-2.5 font-medium">{item.server_label}</td>
                                                <td className="px-4 py-2.5 font-mono">
                                                    #{item.number} · {item.port}/{item.proto}
                                                    {item.v6 ? ' (v6)' : ''}
                                                </td>
                                                <td className="px-4 py-2.5 font-mono">{item.source}</td>
                                                <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                                    {item.comment || '-'}
                                                </td>
                                                <td className="px-4 py-2.5">
                                                    <span
                                                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                                            item.managed
                                                                ? 'border-indigo-500/30 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                                                                : 'border-amber-500/30 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                                        }`}
                                                    >
                                                        {item.managed ? 'JagaServer' : 'Manual'}
                                                    </span>
                                                </td>
                                                {isOwner && (
                                                    <td className="px-4 py-2.5 text-right">
                                                        {canDelete ? (
                                                            <button
                                                                type="button"
                                                                disabled={locked}
                                                                onClick={() =>
                                                                    setConfirm({ type: 'wl_delete_one', item })
                                                                }
                                                                className="rounded border border-rose-500/40 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                                                            >
                                                                Hapus
                                                            </button>
                                                        ) : (
                                                            <span className="text-[11px] text-slate-400">
                                                                Protected
                                                            </span>
                                                        )}
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={filteredWhitelist.length}
                        page={whitelistPagination.page}
                        pageSize={whitelistPagination.pageSize}
                        onPageChange={whitelistPagination.setPage}
                        onPageSizeChange={whitelistPagination.setPageSize}
                    />
                </div>

                {/* Change Requests (Telegram Approval) */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            Approval Telegram (Aksi Berisiko)
                        </h2>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                <tr>
                                    <th className="px-4 py-2.5">Waktu (WIB)</th>
                                    <th className="px-4 py-2.5">Kind</th>
                                    <th className="px-4 py-2.5">Server</th>
                                    <th className="px-4 py-2.5">Detail</th>
                                    <th className="px-4 py-2.5">Peminta</th>
                                    <th className="px-4 py-2.5">Status</th>
                                    <th className="px-4 py-2.5">Kedaluwarsa (WIB)</th>
                                    <th className="px-4 py-2.5">Hasil</th>
                                    <th className="px-4 py-2.5 text-right">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {changeRequests.length === 0 ? (
                                    <tr>
                                        <td colSpan={9} className="px-4 py-5 text-center text-slate-500">
                                            Belum ada permintaan approval.
                                        </td>
                                    </tr>
                                ) : (
                                    crPagination.paginatedItems.map((cr) => (
                                        <tr key={cr.id}>
                                            <td className="px-4 py-2.5 text-slate-500">{formatWib(cr.created_at)}</td>
                                            <td className="px-4 py-2.5 font-mono font-medium">{cr.kind}</td>
                                            <td className="px-4 py-2.5">{cr.server_label}</td>
                                            <td className="px-4 py-2.5 font-mono">
                                                {cr.payload.ip ?? '-'}:{cr.payload.port ?? '-'}
                                                {cr.payload.ttl ? ` (${cr.payload.ttl})` : ''}
                                            </td>
                                            <td className="px-4 py-2.5">{cr.requester_name}</td>
                                            <td className="px-4 py-2.5">
                                                <span
                                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusBadge(
                                                        cr.status,
                                                    )}`}
                                                >
                                                    {cr.status}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5 text-slate-500">{formatWib(cr.expires_at)}</td>
                                            <td className="max-w-xs truncate px-4 py-2.5 text-slate-500">
                                                {cr.result ?? '-'}
                                            </td>
                                            <td className="px-4 py-2.5 text-right">
                                                {cr.can_decide_inline && !locked ? (
                                                    <div className="inline-flex gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setConfirm({
                                                                    type: 'cr_decide',
                                                                    cr,
                                                                    decision: 'approve',
                                                                })
                                                            }
                                                            className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                                                        >
                                                            Approve
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setConfirm({
                                                                    type: 'cr_decide',
                                                                    cr,
                                                                    decision: 'reject',
                                                                })
                                                            }
                                                            className="rounded border border-rose-500/40 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                                                        >
                                                            Reject
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <span className="text-slate-400">-</span>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={changeRequests.length}
                        page={crPagination.page}
                        pageSize={crPagination.pageSize}
                        onPageChange={crPagination.setPage}
                        onPageSizeChange={crPagination.setPageSize}
                    />
                </div>

                {/* Recent Access Events */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            Riwayat Eksekusi Access Control
                        </h2>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                                <tr>
                                    <th className="px-4 py-2.5">Waktu (WIB)</th>
                                    <th className="px-4 py-2.5">Aksi</th>
                                    <th className="px-4 py-2.5">Server</th>
                                    <th className="px-4 py-2.5">IP / Port</th>
                                    <th className="px-4 py-2.5">Hasil</th>
                                    <th className="px-4 py-2.5">Pelaku</th>
                                    <th className="px-4 py-2.5">Output</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {events.length === 0 ? (
                                    <tr>
                                        <td colSpan={7} className="px-4 py-5 text-center text-slate-500">
                                            Belum ada riwayat event.
                                        </td>
                                    </tr>
                                ) : (
                                    eventsPagination.paginatedItems.map((ev) => (
                                        <tr key={ev.id}>
                                            <td className="px-4 py-2.5 text-slate-500">{formatWib(ev.created_at)}</td>
                                            <td className="px-4 py-2.5 font-mono font-medium">{ev.action}</td>
                                            <td className="px-4 py-2.5">{ev.server_label}</td>
                                            <td className="px-4 py-2.5 font-mono">
                                                {ev.ip}
                                                {ev.port ? `:${ev.port}` : ''}
                                            </td>
                                            <td className="px-4 py-2.5">
                                                <span
                                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusBadge(
                                                        ev.result,
                                                    )}`}
                                                >
                                                    {ev.result}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5">{ev.actor_name}</td>
                                            <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[11px] text-slate-500">
                                                {ev.output ?? '-'}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination
                        total={events.length}
                        page={eventsPagination.page}
                        pageSize={eventsPagination.pageSize}
                        onPageChange={eventsPagination.setPage}
                        onPageSizeChange={eventsPagination.setPageSize}
                    />
                </div>
            </div>

            {/* Confirmation Modal */}
            {confirm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
                    <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                            {confirm.type === 'allow' && 'Konfirmasi Izinkan IP'}
                            {confirm.type === 'revoke' &&
                                (confirm.rule.status === 'active'
                                    ? 'Konfirmasi Cabut Rule'
                                    : 'Konfirmasi Hapus Riwayat Rule')}
                            {confirm.type === 'unban' && 'Konfirmasi Unban IP'}
                            {confirm.type === 'cr_decide' &&
                                (confirm.decision === 'approve'
                                    ? 'Konfirmasi Approve Permintaan'
                                    : 'Konfirmasi Reject Permintaan')}
                            {confirm.type === 'lock' && 'Konfirmasi Kunci Access Control'}
                            {confirm.type === 'wl_delete_one' && 'Konfirmasi Hapus Rule UFW'}
                            {confirm.type === 'wl_delete_bulk' && 'Konfirmasi Hapus Rule Terpilih'}
                            {confirm.type === 'rules_delete_bulk' && 'Konfirmasi Hapus Trusted Rules Terpilih'}
                            {confirm.type === 'wl_delete_all' && 'Konfirmasi Hapus Semua Rule 3306'}
                        </h3>

                        <div className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                            {confirm.type === 'allow' && (
                                <>
                                    <p>
                                        {confirm.needsApproval
                                            ? 'Permintaan ini akan dikirim ke Telegram owner untuk approval (berlaku 15 menit):'
                                            : 'Anda akan membuka akses firewall untuk IP Anda:'}
                                    </p>
                                    <ul className="space-y-1 rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        <li>Server: {confirm.serverLabel}</li>
                                        <li>IP: {confirm.ip}</li>
                                        <li>Port: {confirm.port}</li>
                                        <li>TTL: {confirm.ttl}</li>
                                    </ul>
                                </>
                            )}
                            {confirm.type === 'revoke' && (
                                <>
                                    <p>
                                        {confirm.rule.status !== 'active'
                                            ? `Anda akan menghapus riwayat rule (${confirm.rule.status}) ini dari daftar:`
                                            : confirm.needsApproval
                                              ? 'Rule ini milik user lain sehingga membutuhkan approval Telegram:'
                                              : 'Anda akan mencabut rule firewall berikut:'}
                                    </p>
                                    <ul className="space-y-1 rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        <li>Server: {confirm.rule.server_label}</li>
                                        <li>IP: {confirm.rule.ip}</li>
                                        <li>Port: {confirm.rule.port}</li>
                                    </ul>
                                </>
                            )}
                            {confirm.type === 'unban' && (
                                <>
                                    <p>Anda akan menghapus blokir Fail2ban untuk IP Anda:</p>
                                    <ul className="space-y-1 rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        <li>Server: {confirm.serverLabel}</li>
                                        <li>IP: {confirm.ip}</li>
                                    </ul>
                                </>
                            )}
                            {confirm.type === 'cr_decide' && (
                                <>
                                    <p>
                                        {confirm.decision === 'approve'
                                            ? 'Anda akan menyetujui dan langsung mengeksekusi permintaan berikut (IP sama):'
                                            : 'Anda akan menolak permintaan berikut:'}
                                    </p>
                                    <ul className="space-y-1 rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        <li>Kind: {confirm.cr.kind}</li>
                                        <li>Server: {confirm.cr.server_label}</li>
                                        <li>
                                            Target: {confirm.cr.payload.ip ?? '-'}:{confirm.cr.payload.port ?? '-'}
                                        </li>
                                        <li>Requester IP: {confirm.cr.requester_ip}</li>
                                    </ul>
                                </>
                            )}
                            {confirm.type === 'lock' && (
                                <div className="space-y-3">
                                    <p>
                                        Kunci ini bersifat <span className="font-semibold">global</span> untuk{' '}
                                        <span className="font-semibold">semua server aktif</span> ({servers.length}{' '}
                                        server):
                                    </p>
                                    <ul className="space-y-1 rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        {servers.map((s) => (
                                            <li key={s.id}>
                                                • {s.label} ({s.hostname})
                                            </li>
                                        ))}
                                    </ul>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Setelah dikunci, seluruh aksi allow, revoke, dan unban di halaman ini
                                        dinonaktifkan sampai dibuka lewat CLI server.
                                    </p>
                                    <input
                                        type="text"
                                        value={lockConfirmation}
                                        onChange={(e) => setLockConfirmation(e.target.value)}
                                        placeholder="Ketik LOCK untuk konfirmasi"
                                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                    />
                                </div>
                            )}

                            {confirm.type === 'wl_delete_one' && (
                                <ul className="space-y-1 rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                    <li>Server: {confirm.item.server_label}</li>
                                    <li>Rule: #{confirm.item.number}</li>
                                    <li>
                                        Target: {confirm.item.source}:{confirm.item.port}/{confirm.item.proto}
                                    </li>
                                    <li>Komentar: {confirm.item.comment || '-'}</li>
                                </ul>
                            )}

                            {confirm.type === 'wl_delete_bulk' && (
                                <div className="space-y-2">
                                    <p>Hapus {confirm.items.length} rule UFW terpilih:</p>
                                    <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        {confirm.items.map((it) => (
                                            <li key={`${it.server_id}:${it.number}:${it.source}`}>
                                                • {it.server_label} #{it.number} {it.source}:{it.port}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            {confirm.type === 'rules_delete_bulk' && (
                                <div className="space-y-2">
                                    <p>Hapus {confirm.rules.length} riwayat trusted rule terpilih:</p>
                                    <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">
                                        {confirm.rules.map((r) => (
                                            <li key={r.id}>
                                                • {r.server_label} — {r.ip}:{r.port} ({r.status})
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            {confirm.type === 'wl_delete_all' && (
                                <div className="space-y-3">
                                    <p>
                                        Anda akan menghapus <span className="font-semibold">{confirm.count} rule</span>{' '}
                                        port <span className="font-mono font-semibold">{confirm.port}</span> pada{' '}
                                        <span className="font-semibold">{confirm.serverLabel}</span>. Rule 22/80/443
                                        tidak tersentuh dan backup UFW dibuat sebelum penghapusan.
                                    </p>
                                    <input
                                        type="text"
                                        value={deleteAllConfirm}
                                        onChange={(e) => setDeleteAllConfirm(e.target.value)}
                                        placeholder="Ketik HAPUS SEMUA 3306"
                                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                    />
                                </div>
                            )}
                        </div>

                        <div className="mt-5 flex justify-end gap-3">
                            <button
                                type="button"
                                disabled={submitting}
                                onClick={() => setConfirm(null)}
                                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                disabled={
                                    submitting ||
                                    (confirm.type === 'lock' && lockConfirmation.trim() !== 'LOCK') ||
                                    (confirm.type === 'wl_delete_all' &&
                                        deleteAllConfirm.trim() !== `HAPUS SEMUA ${confirm.port}`)
                                }
                                onClick={executeConfirm}
                                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {submitting ? 'Memproses...' : 'Ya, Jalankan'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
