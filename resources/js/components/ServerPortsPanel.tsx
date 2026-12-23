import type { ServerPortItem } from '../types';

export interface PortListener {
    proto: string;
    bind_address: string;
    port: number;
}

const SERVICE_NAMES: Record<number, string> = {
    21: 'FTP',
    22: 'SSH',
    25: 'SMTP',
    80: 'HTTP',
    443: 'HTTPS',
    3306: 'MySQL',
    5432: 'PostgreSQL',
    6379: 'Redis',
    8080: 'HTTP alternatif',
    27017: 'MongoDB',
};

const DATABASE_PORTS = [3306, 5432, 6379, 27017];

const STATUS_LABELS: Record<ServerPortItem['status'], string> = {
    open: 'Terbuka',
    closed: 'Tertutup',
    filtered: 'Tertutup (tidak merespons)',
    unknown: 'Tidak diketahui',
};

function statusStyle(item: ServerPortItem): string {
    if (item.status === 'open') {
        return DATABASE_PORTS.includes(item.port)
            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    }
    return 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
}

function isLoopback(address: string): boolean {
    return address.startsWith('127.') || address === '::1' || address.startsWith('::ffff:127.');
}

function describeListener(port: number, listeners: PortListener[]): string {
    const matches = listeners.filter((l) => l.port === port && l.proto.startsWith('tcp'));
    if (matches.length === 0) return 'Tidak listening';
    return matches.every((l) => isLoopback(l.bind_address)) ? 'Listening, hanya lokal' : 'Listening';
}

function formatCheckedAt(raw: string): string {
    return `${new Date(raw).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    })} WIB`;
}

export function ServerPortsPanel({
    ports,
    listeners,
    sshPort,
}: {
    ports: ServerPortItem[];
    listeners?: PortListener[];
    sshPort: number;
}) {
    const openCount = ports.filter((p) => p.status === 'open').length;
    // An empty list means the collector could not run `ss`, since a host reached over SSH always has a listener.
    const knownListeners = listeners && listeners.length > 0 ? listeners : null;

    return (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Status Port</h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Dicek dari JagaServer. Hasilnya bisa berbeda dari jaringan lain bila firewall membatasi IP.
                    </p>
                </div>
                {ports.length > 0 && (
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {openCount} terbuka dari {ports.length} · {formatCheckedAt(ports[0].checked_at)}
                    </span>
                )}
            </div>
            {ports.length === 0 ? (
                <p className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                    Port belum dicek. Status muncul setelah probe berikutnya.
                </p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                        <thead>
                            <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                <th className="px-5 py-2.5">Port</th>
                                <th className="px-5 py-2.5">Layanan</th>
                                <th className="px-5 py-2.5">Status</th>
                                <th className="px-5 py-2.5">Di dalam server</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                            {ports.map((item) => (
                                <tr key={item.port}>
                                    <td className="px-5 py-2 font-mono font-semibold text-slate-900 dark:text-white">
                                        {item.port}
                                    </td>
                                    <td className="px-5 py-2 text-slate-600 dark:text-slate-300">
                                        {item.port === sshPort ? 'SSH' : (SERVICE_NAMES[item.port] ?? '-')}
                                    </td>
                                    <td className="px-5 py-2">
                                        <span className={`rounded-full px-2.5 py-0.5 font-medium ${statusStyle(item)}`}>
                                            {STATUS_LABELS[item.status]}
                                        </span>
                                    </td>
                                    <td className="px-5 py-2 text-slate-500 dark:text-slate-400">
                                        {knownListeners ? describeListener(item.port, knownListeners) : '-'}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
