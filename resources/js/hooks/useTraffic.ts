import { useEffect, useRef, useState } from 'react';
import type { Range } from '../components/traffic/events';
import type { LiveRequest } from '../components/traffic/LiveRequestList';

export interface TrafficOverview {
    requests_in_range: number;
    since_opened: number;
    sampled_requests: number;
    last_received_at: string | null;
    by_continent: { continent: string | null; count: number }[];
    by_country: { country_code: string | null; count: number }[];
    live: LiveRequest[];
}

const POLL_INTERVAL_MS = 12_000;

/** Polls the traffic overview, except while paused or while the tab is hidden. */
export function useTraffic(serverId: number, range: Range, attacksOnly: boolean, paused: boolean) {
    const [data, setData] = useState<TrafficOverview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const openedAt = useRef(new Date().toISOString());

    useEffect(() => {
        if (paused) return;
        const request = new AbortController();

        const refresh = async () => {
            const query = new URLSearchParams({
                range,
                opened_at: openedAt.current,
                attacks_only: String(attacksOnly),
            });
            try {
                const res = await fetch(`/api/servers/${serverId}/traffic?${query}`, {
                    headers: { Accept: 'application/json' },
                    signal: request.signal,
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                setData((await res.json()) as TrafficOverview);
                setError(null);
            } catch (err) {
                if (request.signal.aborted) return;
                setError(err instanceof Error ? err.message : String(err));
            }
        };

        void refresh();
        const timer = window.setInterval(() => {
            if (!document.hidden) void refresh();
        }, POLL_INTERVAL_MS);
        return () => {
            request.abort();
            window.clearInterval(timer);
        };
    }, [serverId, range, attacksOnly, paused]);

    return { data, error };
}

export function useNow(): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);
    return now;
}
