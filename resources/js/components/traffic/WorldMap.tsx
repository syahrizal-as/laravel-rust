import { DARK_PALETTE, LIGHT_PALETTE, MAP_SUBJECTS, type MapSubject, markerScale, type TrafficMarker } from './world';
import { OUTLINES } from './outlines';

interface WorldMapProps {
    markers: TrafficMarker[];
    subject: MapSubject;
    dark: boolean;
    onHover: (marker: TrafficMarker | null) => void;
}

// The map ends at 58°S, but the SVG shows more than its viewBox in tall cards.
const LAND_PATH = OUTLINES.filter((outline) => outline.some((value, i) => i % 2 === 1 && value > -58))
    .map((outline) => {
        let path = '';
        for (let i = 0; i < outline.length; i += 2) {
            path += `${i === 0 ? 'M' : 'L'}${outline[i]} ${-outline[i + 1]}`;
        }
        return `${path}Z`;
    })
    .join('');

const GRID_PATH = [
    ...Array.from({ length: 25 }, (_, i) => `M${i * 15 - 180} -84V58`),
    ...Array.from({ length: 10 }, (_, i) => `M-180 ${i * 15 - 75}H180`),
].join('');

/** Flat map for devices without WebGL, and for anyone who prefers it over the globe. */
export default function WorldMap({ markers, subject, dark, onHover }: WorldMapProps) {
    const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;
    const { color, label } = MAP_SUBJECTS[subject];
    const busiest = Math.max(1, ...markers.map((marker) => marker.count));

    return (
        <svg viewBox="-180 -84 360 142" className="h-full w-full" role="img" aria-label={`Peta ${label}`}>
            <path d={GRID_PATH} stroke={palette.grid} strokeWidth={0.3} fill="none" />
            <path d={LAND_PATH} fill={palette.land} stroke={palette.border} strokeWidth={0.3} strokeLinejoin="round" />
            {markers.map((marker) => {
                const radius = 1.6 * markerScale(marker.count, busiest);
                return (
                    <g
                        key={marker.countryCode}
                        transform={`translate(${marker.lon} ${-marker.lat})`}
                        fill={palette[color]}
                        onPointerEnter={() => onHover(marker)}
                        onPointerLeave={() => onHover(null)}
                    >
                        {marker.pulsedAt !== null && (
                            <circle
                                key={marker.pulsedAt}
                                r={radius}
                                className="animate-map-pulse"
                                fill="none"
                                stroke={palette[color]}
                                strokeWidth={0.5}
                            />
                        )}
                        <circle r={radius * 2.4} opacity={0.18} />
                        <circle r={radius} />
                    </g>
                );
            })}
        </svg>
    );
}
