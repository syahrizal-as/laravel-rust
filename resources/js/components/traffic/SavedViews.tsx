import { router } from '@inertiajs/react';
import { type FormEvent, useState } from 'react';
import { BUTTON } from './events';

export interface EventView {
    id: number;
    name: string;
    query_string: string;
}

interface SavedViewsProps {
    serverId: number;
    views: EventView[];
    query: string;
}

/** Filter combinations the user saved, usable on every server. */
export function SavedViews({ serverId, views, query }: SavedViewsProps) {
    const [naming, setNaming] = useState(false);
    const [name, setName] = useState('');

    const save = (event: FormEvent) => {
        event.preventDefault();
        router.post(
            '/event-views',
            { name: name.trim(), query_string: query },
            {
                preserveScroll: true,
                preserveState: true,
                onSuccess: () => {
                    setNaming(false);
                    setName('');
                },
            },
        );
    };

    return (
        <>
            {views.map((view) => (
                <span
                    key={view.id}
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                    <button
                        type="button"
                        onClick={() =>
                            router.get(`/servers/${serverId}/events?${view.query_string}`, {}, { preserveState: true })
                        }
                        className="py-1.5 pl-3 hover:underline"
                    >
                        {view.name}
                    </button>
                    <button
                        type="button"
                        aria-label={`Hapus tampilan ${view.name}`}
                        onClick={() =>
                            router.delete(`/event-views/${view.id}`, { preserveScroll: true, preserveState: true })
                        }
                        className="px-2 py-1.5 text-slate-500 hover:text-rose-600 dark:text-slate-400"
                    >
                        ×
                    </button>
                </span>
            ))}
            {naming ? (
                <form onSubmit={save} className="inline-flex gap-2">
                    <input
                        autoFocus
                        required
                        maxLength={60}
                        aria-label="Nama tampilan"
                        placeholder="Nama tampilan"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        className="w-40 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button type="submit" className={BUTTON}>
                        Simpan
                    </button>
                    <button type="button" onClick={() => setNaming(false)} className={BUTTON}>
                        Batal
                    </button>
                </form>
            ) : (
                <button type="button" onClick={() => setNaming(true)} className={BUTTON}>
                    Save view
                </button>
            )}
        </>
    );
}
