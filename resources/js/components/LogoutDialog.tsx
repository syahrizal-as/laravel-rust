import { router } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';

export function LogoutIcon({ className }: { className: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
        >
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <path d="m16 17 5-5-5-5" />
            <path d="M21 12H9" />
        </svg>
    );
}

export function LogoutDialog({ onClose }: { onClose: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [leaving, setLeaving] = useState(false);

    useEffect(() => dialog.current?.showModal(), []);

    const logout = () =>
        router.post('/logout', {}, { onStart: () => setLeaving(true), onFinish: () => setLeaving(false) });

    return (
        <dialog
            ref={dialog}
            aria-labelledby="logout-title"
            onClose={onClose}
            onClick={(event) => event.target === dialog.current && dialog.current.close()}
            className="m-auto w-full max-w-sm rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900 dark:text-white"
        >
            <div className="p-6">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-300">
                    <LogoutIcon className="h-5 w-5" />
                </span>
                <h2 id="logout-title" className="mt-4 text-base font-semibold">
                    Keluar dari JagaServer?
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Kamu perlu login lagi untuk membuka dashboard. Monitoring server tetap berjalan.
                </p>
                <div className="mt-6 flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={() => dialog.current?.close()}
                        className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                        Batal
                    </button>
                    <button
                        type="button"
                        disabled={leaving}
                        onClick={logout}
                        className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                    >
                        {leaving ? 'Keluar…' : 'Ya, logout'}
                    </button>
                </div>
            </div>
        </dialog>
    );
}
