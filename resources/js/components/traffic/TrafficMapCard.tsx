import { Component, lazy, type ReactNode, Suspense, useCallback, useEffect, useState } from 'react';
import { useDarkMode } from '../../hooks/useDarkMode';
import { countryCodeToFlag } from '../IpGeoBadge';
import { MAP_SUBJECTS, type MapSubject, type TrafficMarker } from './world';
import type { GlobeCommand, GlobePoint } from './WorldGlobe';

const WorldGlobe = lazy(() => import('./WorldGlobe'));
const WorldMap = lazy(() => import('./WorldMap'));

type MapMode = '3d' | '2d';

const MODE_KEY = 'jaga-traffic-map';
const CONTROL =
    'flex h-8 min-w-8 items-center justify-center rounded-lg border border-slate-200 bg-white/90 px-2 text-xs font-semibold text-slate-700 shadow-sm backdrop-blur transition hover:bg-white dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200 dark:hover:bg-slate-800';

function supportsWebGl(): boolean {
    try {
        return document.createElement('canvas').getContext('webgl2') !== null;
    } catch {
        return false;
    }
}

class GlobeBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch() {
        this.props.onFail();
    }

    render() {
        return this.state.failed ? null : this.props.children;
    }
}

function MapLoading({ mode }: { mode: MapMode }) {
    return (
        <div role="status" className="flex h-full items-center justify-center">
            <div
                className={`flex max-w-full animate-pulse items-center justify-center border border-sky-200 bg-sky-100/80 text-xs text-slate-600 motion-reduce:animate-none dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 ${
                    mode === '3d' ? 'aspect-square h-[92%] rounded-full' : 'h-4/5 w-full rounded-xl'
                }`}
            >
                {mode === '3d' ? 'Memuat globe 3D…' : 'Memuat peta…'}
            </div>
        </div>
    );
}

export function TrafficMapCard({
    markers,
    subject = 'traffic',
    focus,
}: {
    markers: TrafficMarker[];
    subject?: MapSubject;
    focus?: GlobePoint;
}) {
    const { unit, label } = MAP_SUBJECTS[subject];
    const dark = useDarkMode();
    const [mode, setMode] = useState<MapMode | null>(null);
    const [globeAvailable, setGlobeAvailable] = useState(true);
    const [rotating, setRotating] = useState(true);
    const [command, setCommand] = useState<GlobeCommand | null>(null);
    const [hoveredCode, setHoveredCode] = useState<string | null>(null);

    useEffect(() => {
        const available = supportsWebGl();
        setGlobeAvailable(available);
        setMode(available && localStorage.getItem(MODE_KEY) !== '2d' ? '3d' : '2d');
        setRotating(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }, []);

    const chooseMode = (next: MapMode) => {
        localStorage.setItem(MODE_KEY, next);
        setHoveredCode(null);
        setMode(next);
    };
    const send = (kind: GlobeCommand['kind']) => setCommand((previous) => ({ id: (previous?.id ?? 0) + 1, kind }));
    const onHover = useCallback((marker: TrafficMarker | null) => setHoveredCode(marker?.countryCode ?? null), []);
    const onGlobeFail = useCallback(() => {
        setGlobeAvailable(false);
        setMode('2d');
    }, []);
    const hovered = markers.find((marker) => marker.countryCode === hoveredCode);

    return (
        <section
            aria-label={`Peta ${label}`}
            className="relative h-[420px] overflow-hidden rounded-xl border border-slate-200 bg-gradient-to-b from-sky-50 to-white shadow-sm lg:h-[520px] dark:border-slate-800 dark:from-slate-900 dark:to-slate-950"
        >
            {mode === '3d' && (
                <>
                    <div
                        aria-hidden
                        className="absolute bottom-6 left-1/2 h-8 w-64 -translate-x-1/2 rounded-[50%] bg-slate-900/15 blur-xl dark:bg-black/50"
                    />
                    <div className="absolute inset-0 cursor-grab active:cursor-grabbing">
                        <GlobeBoundary onFail={onGlobeFail}>
                            <Suspense fallback={<MapLoading mode="3d" />}>
                                <WorldGlobe
                                    markers={markers}
                                    subject={subject}
                                    focus={focus}
                                    dark={dark}
                                    rotating={rotating}
                                    command={command}
                                    onHover={onHover}
                                />
                            </Suspense>
                        </GlobeBoundary>
                    </div>
                </>
            )}
            {mode === '2d' && (
                <div className="absolute inset-0 px-4 pt-14 pb-4">
                    <Suspense fallback={<MapLoading mode="2d" />}>
                        <WorldMap markers={markers} subject={subject} dark={dark} onHover={onHover} />
                    </Suspense>
                </div>
            )}

            {hovered && (
                <div className="pointer-events-none absolute top-4 left-4 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-md dark:border-slate-700 dark:bg-slate-900/95">
                    <span className="font-semibold text-slate-900 dark:text-white">
                        {countryCodeToFlag(hovered.countryCode)} {hovered.name}
                    </span>
                    <span className="ml-2 text-slate-500 tabular-nums dark:text-slate-400">
                        {hovered.count.toLocaleString('id-ID')} {unit}
                    </span>
                </div>
            )}

            <div className="absolute top-4 right-4 flex gap-2">
                {globeAvailable && (
                    <div className="flex rounded-lg border border-slate-200 bg-white/90 p-0.5 shadow-sm backdrop-blur dark:border-slate-700 dark:bg-slate-900/80">
                        {(['3d', '2d'] as const).map((option) => (
                            <button
                                key={option}
                                type="button"
                                aria-pressed={mode === option}
                                onClick={() => chooseMode(option)}
                                className={`rounded-md px-2.5 py-1 text-xs font-semibold uppercase transition ${
                                    mode === option
                                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                                }`}
                            >
                                {option}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {mode === '3d' && (
                <div className="absolute right-4 bottom-4 flex gap-2">
                    <button type="button" className={CONTROL} onClick={() => setRotating(!rotating)}>
                        {rotating ? 'Stop rotasi' : 'Putar'}
                    </button>
                    <button type="button" className={CONTROL} aria-label="Perkecil" onClick={() => send('zoom-out')}>
                        −
                    </button>
                    <button type="button" className={CONTROL} aria-label="Perbesar" onClick={() => send('zoom-in')}>
                        +
                    </button>
                    <button type="button" className={CONTROL} onClick={() => send('reset')}>
                        Reset
                    </button>
                </div>
            )}
        </section>
    );
}
