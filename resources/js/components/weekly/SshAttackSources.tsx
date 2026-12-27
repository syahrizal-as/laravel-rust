import { useMemo } from 'react';
import { IpGeoBadge, type IpGeoMap } from '../IpGeoBadge';
import { CARD, countryName } from '../traffic/events';
import { TrafficMapCard } from '../traffic/TrafficMapCard';
import { countryPoint, type TrafficMarker } from '../traffic/world';
import { formatNumber, type WeeklyServerRow } from './report';

const TOP_IPS = 8;

interface Attacker {
    ip: string;
    attempts: number;
    servers: string[];
}

function collectAttackers(servers: WeeklyServerRow[]): Attacker[] {
    const byIp = new Map<string, Attacker>();
    for (const row of servers) {
        for (const { ip, attempts } of row.ssh_failed_sources) {
            const attacker = byIp.get(ip) ?? { ip, attempts: 0, servers: [] };
            attacker.attempts += attempts;
            if (!attacker.servers.includes(row.label)) attacker.servers.push(row.label);
            byIp.set(ip, attacker);
        }
    }
    return [...byIp.values()].sort((a, b) => b.attempts - a.attempts || a.ip.localeCompare(b.ip));
}

function markCountries(attackers: Attacker[], ipGeo: IpGeoMap): TrafficMarker[] {
    const attempts = new Map<string, number>();
    for (const attacker of attackers) {
        const code = ipGeo[attacker.ip]?.country_code.toUpperCase();
        if (code) attempts.set(code, (attempts.get(code) ?? 0) + attacker.attempts);
    }
    const busiestFirst = [...attempts].sort(([, a], [, b]) => b - a);
    return busiestFirst.flatMap(([countryCode, count]) => {
        const point = countryPoint(countryCode);
        return point ? [{ countryCode, name: countryName(countryCode), count, pulsedAt: null, ...point }] : [];
    });
}

function BannedIps({ servers, ipGeo }: { servers: WeeklyServerRow[]; ipGeo: IpGeoMap }) {
    const hosts = servers.filter((row) => row.fail2ban_banned_ips.length > 0);
    if (hosts.length === 0) return null;
    const total = hosts.reduce((sum, row) => sum + row.fail2ban_banned_ips.length, 0);

    return (
        <details className={`${CARD} px-5 py-4 text-sm`}>
            <summary className="cursor-pointer font-medium text-slate-900 dark:text-white">
                {formatNumber(total)} IP sedang diblokir fail2ban
            </summary>
            <dl className="mt-4 space-y-4">
                {hosts.map((row) => (
                    <div key={row.server_id}>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">{row.label}</dt>
                        <dd className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-xs text-slate-700 dark:text-slate-200">
                            {row.fail2ban_banned_ips.map((ip) => (
                                <span key={ip} className="inline-flex items-center gap-1.5">
                                    {ip}
                                    <IpGeoBadge geo={ipGeo[ip]} />
                                </span>
                            ))}
                        </dd>
                    </div>
                ))}
            </dl>
        </details>
    );
}

export function SshAttackSources({ servers, ipGeo }: { servers: WeeklyServerRow[]; ipGeo: IpGeoMap }) {
    const attackers = useMemo(() => collectAttackers(servers), [servers]);
    const markers = useMemo(() => markCountries(attackers, ipGeo), [attackers, ipGeo]);
    const total = attackers.reduce((sum, attacker) => sum + attacker.attempts, 0);
    const mapped = markers.reduce((sum, marker) => sum + marker.count, 0);
    const top = attackers.slice(0, TOP_IPS);

    return (
        <section aria-labelledby="ssh-attacks" className="space-y-4">
            <div>
                <h2 id="ssh-attacks" className="text-sm font-semibold text-slate-900 dark:text-white">
                    Asal serangan SSH
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {total > 0
                        ? `${formatNumber(total)} login gagal dari ${formatNumber(attackers.length)} IP pada pemeriksaan terakhir tiap server.`
                        : 'Tidak ada login SSH gagal pada pemeriksaan terakhir tiap server.'}
                    {mapped < total && ` ${formatNumber(total - mapped)} di antaranya tidak diketahui negaranya.`}
                </p>
            </div>

            {total > 0 && (
                <div className="grid gap-4 xl:grid-cols-5">
                    <div className="min-w-0 xl:col-span-3">
                        <TrafficMapCard markers={markers} subject="attack" focus={markers[0]} />
                    </div>
                    <div className={`${CARD} flex min-w-0 flex-col p-5 xl:col-span-2`}>
                        <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400">IP terbanyak</h3>
                        <ol className="mt-3 flex flex-1 flex-col justify-between gap-1.5">
                            {top.map((attacker) => (
                                <li key={attacker.ip}>
                                    <div className="flex items-center gap-2 text-sm">
                                        <span className="truncate font-mono text-[13px] font-medium text-slate-900 dark:text-white">
                                            {attacker.ip}
                                        </span>
                                        <IpGeoBadge geo={ipGeo[attacker.ip]} />
                                        <span className="ml-auto text-slate-700 tabular-nums dark:text-slate-200">
                                            {formatNumber(attacker.attempts)}
                                        </span>
                                    </div>
                                    <div
                                        aria-hidden
                                        className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                                    >
                                        <div
                                            className="h-full rounded-full bg-rose-600 dark:bg-rose-400"
                                            style={{ width: `${(attacker.attempts / top[0].attempts) * 100}%` }}
                                        />
                                    </div>
                                    <div
                                        className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400"
                                        title={attacker.servers.join(', ')}
                                    >
                                        {attacker.servers.join(', ')}
                                    </div>
                                </li>
                            ))}
                        </ol>
                    </div>
                </div>
            )}

            <BannedIps servers={servers} ipGeo={ipGeo} />
        </section>
    );
}
