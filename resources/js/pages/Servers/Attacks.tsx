import { Link } from '@inertiajs/react';
import { useState } from 'react';
import { BUTTON, CARD, eventsQuery, type Range } from '../../components/traffic/events';
import { formatFreshness, LiveRequestList } from '../../components/traffic/LiveRequestList';
import { PauseButton } from '../../components/traffic/PauseButton';
import { TopAttacks } from '../../components/traffic/TopAttacks';
import { TrafficHeader } from '../../components/traffic/TrafficHeader';
import { useNow, useTraffic } from '../../hooks/useTraffic';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

export default function ServerAttacks({ server }: { server: ServerItem }) {
    const [range, setRange] = useState<Range>('24h');
    const [paused, setPaused] = useState(false);
    const { data, error } = useTraffic(server.id, range, true, paused);
    const now = useNow();

    return (
        <AppLayout title={`${server.label} — Attacks`}>
            <div className="space-y-6">
                <TrafficHeader
                    server={server}
                    current="attacks"
                    note={formatFreshness(data, now)}
                    range={range}
                    onRangeChange={setRange}
                />

                {error && (
                    <div
                        role="alert"
                        className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200"
                    >
                        Data serangan gagal dimuat ({error}). Halaman akan mencoba lagi otomatis.
                    </div>
                )}

                <TopAttacks serverId={server.id} range={range} revision={data?.last_received_at ?? null} />

                <section aria-label="Live events" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Live events</h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Request yang ditolak aplikasi (Checked) atau menyasar path sensitif. JagaServer hanya
                                mencatat, tidak memblokir.
                            </p>
                        </div>
                        <div className="flex items-center gap-2">
                            <Link href={`/servers/${server.id}/events?${eventsQuery(range, {})}`} className={BUTTON}>
                                Semua event →
                            </Link>
                            <PauseButton paused={paused} onToggle={() => setPaused(!paused)} />
                        </div>
                    </div>
                    {data && data.live.length > 0 ? (
                        <LiveRequestList requests={data.live} now={now} detailed />
                    ) : (
                        <div className={`${CARD} px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400`}>
                            {data ? 'Tidak ada request mencurigakan dalam rentang ini.' : 'Memuat request…'}
                        </div>
                    )}
                </section>
            </div>
        </AppLayout>
    );
}
