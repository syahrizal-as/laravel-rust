import type { S3Config } from '../types';

export function defaultS3Config(existing?: Partial<S3Config> | null): S3Config {
    return {
        region: existing?.region || 'us-east-1',
        bucket: existing?.bucket || '',
        prefix: existing?.prefix || '',
        addressing_style: existing?.addressing_style === 'virtual' ? 'virtual' : 'path',
        port: existing?.port || 443,
        max_object_age_seconds: existing?.max_object_age_seconds || 172800,
        min_object_count: existing?.min_object_count ?? 1,
        list_limit: existing?.list_limit || 10,
    };
}

interface S3ConfigFieldsProps {
    value: S3Config;
    onChange: (next: S3Config) => void;
    disabled?: boolean;
    error?: string;
}

export function S3ConfigFields({ value, onChange, disabled = false, error }: S3ConfigFieldsProps) {
    const maxAgeHours = Math.max(1, Math.round(value.max_object_age_seconds / 3600));

    const update = <K extends keyof S3Config>(key: K, val: S3Config[K]) => {
        onChange({ ...value, [key]: val });
    };

    return (
        <div className="md:col-span-3 grid gap-4 rounded-xl border border-sky-200 bg-sky-50/50 p-4 dark:border-sky-900/60 dark:bg-sky-950/20 md:grid-cols-4">
            <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div className="text-xs font-semibold text-sky-800 dark:text-sky-300">
                        Object Storage (S3) Configuration
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Hostname endpoint diisi pada field Hostname (mis.{' '}
                        <span className="font-mono">is3.cloudhost.id</span> atau{' '}
                        <span className="font-mono">basic.box.cloudeka.id</span>). Secret file JSON 0600 berisi{' '}
                        <span className="font-mono">access_key_id</span>,{' '}
                        <span className="font-mono">secret_access_key</span>, optional{' '}
                        <span className="font-mono">session_token</span>.
                    </p>
                </div>
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Bucket <span className="text-rose-500">*</span>
                </label>
                <input
                    type="text"
                    required
                    disabled={disabled}
                    value={value.bucket}
                    onChange={(e) => update('bucket', e.target.value.toLowerCase())}
                    placeholder="serverekauto"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Region</label>
                <input
                    type="text"
                    required
                    disabled={disabled}
                    value={value.region}
                    onChange={(e) => update('region', e.target.value)}
                    placeholder="us-east-1"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Prefix (opsional)
                </label>
                <input
                    type="text"
                    disabled={disabled}
                    value={value.prefix}
                    onChange={(e) => update('prefix', e.target.value)}
                    placeholder="ciputat/db/"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Addressing Style</label>
                <select
                    disabled={disabled}
                    value={value.addressing_style}
                    onChange={(e) => update('addressing_style', e.target.value === 'virtual' ? 'virtual' : 'path')}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                    <option value="path">path (host/bucket)</option>
                    <option value="virtual">virtual (bucket.host)</option>
                </select>
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Port</label>
                <input
                    type="number"
                    min={1}
                    max={65535}
                    disabled={disabled}
                    value={value.port}
                    onChange={(e) => update('port', Math.max(1, Math.min(65535, Number(e.target.value) || 443)))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Max Object Age (jam)
                </label>
                <input
                    type="number"
                    min={1}
                    max={720}
                    disabled={disabled}
                    value={maxAgeHours}
                    onChange={(e) =>
                        update(
                            'max_object_age_seconds',
                            Math.max(300, Math.min(2592000, (Number(e.target.value) || 48) * 3600)),
                        )
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Min Object Count</label>
                <input
                    type="number"
                    min={0}
                    max={10000}
                    disabled={disabled}
                    value={value.min_object_count}
                    onChange={(e) =>
                        update('min_object_count', Math.max(0, Math.min(10000, Number(e.target.value) || 0)))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    List Limit (1–100)
                </label>
                <input
                    type="number"
                    min={1}
                    max={100}
                    disabled={disabled}
                    value={value.list_limit}
                    onChange={(e) => update('list_limit', Math.max(1, Math.min(100, Number(e.target.value) || 10)))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
            </div>

            {error && <p className="md:col-span-4 text-xs text-rose-500 dark:text-rose-400">{error}</p>}
        </div>
    );
}
