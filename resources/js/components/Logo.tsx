import { useId } from 'react';

/** The JagaServer mark: a server rack inside a shield. Keep public/favicon.svg in step with it. */
export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
    const gradient = useId();
    return (
        <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden>
            <defs>
                <linearGradient id={gradient} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#38bdf8" />
                    <stop offset="1" stopColor="#4338ca" />
                </linearGradient>
            </defs>
            <path d="M16 1.5 28 5.6v9.9c0 7.4-4.9 12.5-12 15-7.1-2.5-12-7.6-12-15V5.6Z" fill={`url(#${gradient})`} />
            <rect x="8.5" y="8.5" width="15" height="6" rx="1.8" fill="#fff" />
            <rect x="8.5" y="16.5" width="15" height="6" rx="1.8" fill="#fff" />
            <circle cx="12" cy="11.5" r="1.3" fill="#10b981" />
            <circle cx="12" cy="19.5" r="1.3" fill="#10b981" />
            <path d="M15.5 11.5h5M15.5 19.5h5" stroke="#4f46e5" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
    );
}
