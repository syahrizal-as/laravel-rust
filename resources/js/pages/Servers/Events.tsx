import { router } from '@inertiajs/react';
import { useState } from 'react';
import { PillTabs } from '../../components/PillTabs';
import TablePagination from '../../components/TablePagination';
import { EventFilterBar } from '../../components/traffic/EventFilterBar';
import { type EventGroup, eventKey, EventList } from '../../components/traffic/EventList';
import { BUTTON, CARD, type EventFilters, eventsQuery, type Range } from '../../components/traffic/events';
import { HourlyChart, type HourlyCount } from '../../components/traffic/HourlyChart';
import { formatRelative } from '../../components/traffic/LiveRequestList';
import { type EventView, SavedViews } from '../../components/traffic/SavedViews';
import { TrafficHeader } from '../../components/traffic/TrafficHeader';
import { useNow } from '../../hooks/useTraffic';
import AppLayout from '../../layouts/AppLayout';
import type { ServerItem } from '../../types';

interface EventCheck extends EventGroup {
    id: number;
    flagged_at: string;
    flagged_by: string | null;
}

interface EventsProps {
    server: ServerItem;
    range: Range;
    filters: EventFilters;
    page: number;
    per_page: number;
    events: {
        matching_requests: number;
        matching_events: number;
        histogram: HourlyCount[];
        events: EventGroup[];
    };
    checks: EventCheck[];
    views: EventView[];
    can_check: boolean;
}

const KEEP_PLACE = { preserveScroll: true, preserveState: true } as const;

export default function ServerEvents(props: EventsProps) {
    const { server, range, filters, page, per_page: perPage, events, checks, views, can_check: canCheck } = props;
    const [tab, setTab] = useState<'all' | 'manual'>('all');
    const now = useNow();
    const query = eventsQuery(range, filters);
    const checkIds = new Map(checks.map((check) => [eventKey(check), check.id]));

    const visit = (nextRange: Range, nextFilters: EventFilters, nextPage = 1) =>
        router.get(`/servers/${server.id}/events?${eventsQuery(nextRange, nextFilters, nextPage)}`, {}, KEEP_PLACE);
    const flag = ({ ip, path, verdict }: EventGroup) =>
        router.post(`/servers/${server.id}/event-checks`, { ip, path, verdict }, KEEP_PLACE);
    const unflag = (id: number) => router.delete(`/servers/${server.id}/event-checks/${id}`, KEEP_PLACE);

    return (
        <AppLayout title={`${server.label} — Events`}>
            <div className="space-y-6">
                <TrafficHeader
                    server={server}
                    current="events"
                    range={range}
                    onRangeChange={(next) => visit(next, filters)}
                />

                <PillTabs
                    label="Daftar event"
                    options={[
                        { value: 'all', label: 'All events' },
                        { value: 'manual', label: `Manual check (${checks.length})` },
                    ]}
                    value={tab}
                    onChange={setTab}
                />

                {tab === 'all' ? (
                    <>
                        <section aria-label="Filter" className={`${CARD} p-4`}>
                            <EventFilterBar filters={filters} onChange={(next) => visit(range, next)} />
                        </section>

                        <section aria-label="Event yang cocok" className={CARD}>
                            <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
                                <h2 className="text-sm text-slate-600 dark:text-slate-300">
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                        {events.matching_requests.toLocaleString('id-ID')} request
                                    </span>{' '}
                                    dalam{' '}
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                        {events.matching_events.toLocaleString('id-ID')} event
                                    </span>{' '}
                                    cocok dengan filter ini
                                </h2>
                                <div className="flex flex-wrap items-center gap-2">
                                    <SavedViews serverId={server.id} views={views} query={query} />
                                    <a
                                        href={`/api/servers/${server.id}/events/export?${query}`}
                                        className={BUTTON}
                                        download
                                    >
                                        Download CSV
                                    </a>
                                </div>
                            </div>
                            <div className="border-b border-slate-200 p-4 dark:border-slate-800">
                                <HourlyChart hours={events.histogram} />
                            </div>
                            {events.events.length > 0 ? (
                                <EventList
                                    events={events.events}
                                    now={now}
                                    action={
                                        canCheck
                                            ? (event) => {
                                                  const id = checkIds.get(eventKey(event));
                                                  return (
                                                      <button
                                                          type="button"
                                                          aria-pressed={id !== undefined}
                                                          onClick={() => (id === undefined ? flag(event) : unflag(id))}
                                                          className={`${BUTTON} w-24 ${id === undefined ? '' : 'border-sky-500/50 text-sky-700 dark:text-sky-300'}`}
                                                      >
                                                          {id === undefined ? 'Tandai' : '✓ Ditandai'}
                                                      </button>
                                                  );
                                              }
                                            : undefined
                                    }
                                />
                            ) : (
                                <p className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                                    Tidak ada event yang cocok. Coba hapus filter atau perpanjang rentang waktu.
                                </p>
                            )}
                            <TablePagination
                                total={events.matching_events}
                                page={page}
                                pageSize={perPage}
                                onPageChange={(next) => visit(range, filters, next)}
                            />
                        </section>
                    </>
                ) : (
                    <section aria-label="Manual check" className={CARD}>
                        <p className="border-b border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                            Event yang ditandai tim untuk diperiksa. Salinannya tetap ada walaupun data mentah dihapus
                            setelah 48 jam, sampai seseorang menekan Selesai.
                        </p>
                        {checks.length > 0 ? (
                            <EventList
                                events={checks}
                                now={now}
                                note={(check) =>
                                    `Ditandai ${check.flagged_by ?? 'pengguna yang sudah dihapus'}, ${formatRelative(check.flagged_at, now)}`
                                }
                                action={
                                    canCheck
                                        ? (check) => (
                                              <button type="button" onClick={() => unflag(check.id)} className={BUTTON}>
                                                  Selesai
                                              </button>
                                          )
                                        : undefined
                                }
                            />
                        ) : (
                            <p className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                                Belum ada event yang ditandai. Tekan Tandai di tab All events untuk menambahkannya.
                            </p>
                        )}
                    </section>
                )}
            </div>
        </AppLayout>
    );
}
