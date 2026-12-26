import { useEffect, useRef, useState } from 'react';

const DURATION_MS = 700;

export function useCountUp(target: number): number {
    const [value, setValue] = useState(target);
    const shown = useRef(target);

    useEffect(() => {
        const from = shown.current;
        if (from === target) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            shown.current = target;
            setValue(target);
            return;
        }

        const startedAt = performance.now();
        let frame = requestAnimationFrame(function step(now) {
            const progress = Math.min(1, Math.max(0, (now - startedAt) / DURATION_MS));
            shown.current = Math.round(from + (target - from) * (1 - (1 - progress) ** 3));
            setValue(shown.current);
            if (progress < 1) frame = requestAnimationFrame(step);
        });
        return () => cancelAnimationFrame(frame);
    }, [target]);

    return value;
}
