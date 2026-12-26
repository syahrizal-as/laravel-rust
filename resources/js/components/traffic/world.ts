// Label points from Natural Earth (public domain), as [lat, lon]. Indonesia is moved from Sumatra to Kalimantan.
import points from '../../data/country-points.json';

export interface TrafficMarker {
    countryCode: string;
    name: string;
    count: number;
    lat: number;
    lon: number;
    /** performance.now() of the last poll that brought new requests from this country. */
    pulsedAt: number | null;
}

export interface MapPalette {
    ocean: string;
    land: string;
    border: string;
    grid: string;
    glow: string;
    marker: string;
}

export const PULSE_MS = 9000;

export const LIGHT_PALETTE: MapPalette = {
    ocean: '#dbeefb',
    land: '#ffffff',
    border: '#a9bccd',
    grid: '#bddcf0',
    glow: '#7cc4f0',
    marker: '#0284c7',
};

export const DARK_PALETTE: MapPalette = {
    ocean: '#10233b',
    land: '#2b4058',
    border: '#5b7691',
    grid: '#1c3856',
    glow: '#38bdf8',
    marker: '#38bdf8',
};

const POINTS = points as unknown as Record<string, [number, number] | undefined>;

export function countryPoint(countryCode: string): { lat: number; lon: number } | null {
    const point = POINTS[countryCode];
    return point ? { lat: point[0], lon: point[1] } : null;
}

/** Marker size grows with the logarithm of traffic, so one busy country does not hide the rest. */
export function markerScale(count: number, busiest: number): number {
    return 0.55 + 0.75 * (Math.log1p(count) / Math.log1p(Math.max(busiest, 1)));
}
