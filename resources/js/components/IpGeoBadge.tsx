export interface GeoIpInfo {
    country_code: string;
    country: string;
    isp?: string | null;
}

export type IpGeoMap = Record<string, GeoIpInfo>;

export function countryCodeToFlag(countryCode: string): string {
    const code = countryCode.trim().toUpperCase();
    if (code.length !== 2) {
        return '🌐';
    }
    const first = code.codePointAt(0);
    const second = code.codePointAt(1);
    if (first === undefined || second === undefined) {
        return '🌐';
    }
    return String.fromCodePoint(0x1f1e6 + (first - 65), 0x1f1e6 + (second - 65));
}

export function IpGeoBadge({ geo, showCountryName = false }: { geo?: GeoIpInfo; showCountryName?: boolean }) {
    if (!geo) {
        return null;
    }

    const flag = countryCodeToFlag(geo.country_code);
    const title = geo.isp ? `${geo.country} · ${geo.isp}` : geo.country;

    return (
        <span
            title={title}
            className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-sans text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
        >
            <span>{flag}</span>
            <span className="font-mono">
                {showCountryName ? `${geo.country_code} · ${geo.country}` : geo.country_code}
            </span>
        </span>
    );
}
