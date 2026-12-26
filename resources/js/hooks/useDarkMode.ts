import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
}

/** Follows the theme toggle in the layout, for canvases that Tailwind variants cannot style. */
export function useDarkMode(): boolean {
    return useSyncExternalStore(
        subscribe,
        () => document.documentElement.classList.contains('dark'),
        () => true,
    );
}
