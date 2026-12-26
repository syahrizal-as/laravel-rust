use std::net::IpAddr;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

use maxminddb::{Reader, geoip2};

use crate::config::services::GeoLite;

const COUNTRY_FILE: &str = "GeoLite2-Country.mmdb";
const ASN_FILE: &str = "GeoLite2-ASN.mmdb";

#[derive(Debug, Default, PartialEq)]
pub struct IpOrigin {
    pub country_code: Option<String>,
    pub asn_number: Option<i64>,
    pub asn_org: Option<String>,
}

#[derive(Default)]
pub struct Databases {
    country: Option<Reader<Vec<u8>>>,
    asn: Option<Reader<Vec<u8>>>,
}

impl Databases {
    fn open(dir: &Path) -> Self {
        Self {
            country: open_database(&dir.join(COUNTRY_FILE)),
            asn: open_database(&dir.join(ASN_FILE)),
        }
    }

    pub fn origin_of(&self, ip: IpAddr) -> IpOrigin {
        let country = self
            .country
            .as_ref()
            .and_then(|db| db.lookup(ip).ok()?.decode::<geoip2::Country>().ok()?);
        let asn = self
            .asn
            .as_ref()
            .and_then(|db| db.lookup(ip).ok()?.decode::<geoip2::Asn>().ok()?);

        IpOrigin {
            country_code: country.and_then(|record| record.country.iso_code.map(str::to_owned)),
            asn_number: asn
                .as_ref()
                .and_then(|record| record.autonomous_system_number.map(i64::from)),
            asn_org: asn.and_then(|record| record.autonomous_system_organization.map(str::to_owned)),
        }
    }
}

/// The two-letter continent code of an ISO 3166-1 country code.
pub fn continent_of(country_code: &str) -> Option<&'static str> {
    let continent = match country_code {
        "AC" | "AO" | "BF" | "BI" | "BJ" | "BW" | "CD" | "CF" | "CG" | "CI" | "CM" | "CV" | "DJ" | "DZ" | "EG"
        | "EH" | "ER" | "ET" | "GA" | "GH" | "GM" | "GN" | "GQ" | "GW" | "KE" | "KM" | "LR" | "LS" | "LY" | "MA"
        | "MG" | "ML" | "MR" | "MU" | "MW" | "MZ" | "NA" | "NE" | "NG" | "RE" | "RW" | "SC" | "SD" | "SH" | "SL"
        | "SN" | "SO" | "SS" | "ST" | "SZ" | "TA" | "TD" | "TG" | "TN" | "TZ" | "UG" | "YT" | "ZA" | "ZM" | "ZW" => {
            "AF"
        }
        "AQ" | "BV" | "GS" | "HM" | "TF" => "AN",
        "AE" | "AF" | "AM" | "AZ" | "BD" | "BH" | "BN" | "BT" | "CC" | "CN" | "CX" | "GE" | "HK" | "ID" | "IL"
        | "IN" | "IO" | "IQ" | "IR" | "JO" | "JP" | "KG" | "KH" | "KP" | "KR" | "KW" | "KZ" | "LA" | "LB" | "LK"
        | "MM" | "MN" | "MO" | "MV" | "MY" | "NP" | "OM" | "PH" | "PK" | "PS" | "QA" | "RU" | "SA" | "SG" | "SY"
        | "TH" | "TJ" | "TM" | "TR" | "TW" | "UZ" | "VN" | "YE" => "AS",
        "AD" | "AL" | "AT" | "AX" | "BA" | "BE" | "BG" | "BY" | "CH" | "CY" | "CZ" | "DE" | "DK" | "EE" | "ES"
        | "FI" | "FO" | "FR" | "GB" | "GG" | "GI" | "GR" | "HR" | "HU" | "IE" | "IM" | "IS" | "IT" | "JE" | "LI"
        | "LT" | "LU" | "LV" | "MC" | "MD" | "ME" | "MK" | "MT" | "NL" | "NO" | "PL" | "PT" | "RO" | "RS" | "SE"
        | "SI" | "SJ" | "SK" | "SM" | "UA" | "VA" | "XK" => "EU",
        "AG" | "AI" | "AW" | "BB" | "BL" | "BM" | "BQ" | "BS" | "BZ" | "CA" | "CR" | "CU" | "CW" | "DM" | "DO"
        | "GD" | "GL" | "GP" | "GT" | "HN" | "HT" | "JM" | "KN" | "KY" | "LC" | "MF" | "MQ" | "MS" | "MX" | "NI"
        | "PA" | "PM" | "PR" | "SV" | "SX" | "TC" | "TT" | "US" | "VC" | "VG" | "VI" => "NA",
        "AS" | "AU" | "CK" | "FJ" | "FM" | "GU" | "KI" | "MH" | "MP" | "NC" | "NF" | "NR" | "NU" | "NZ" | "PF"
        | "PG" | "PN" | "PW" | "SB" | "TK" | "TL" | "TO" | "TV" | "UM" | "VU" | "WF" | "WS" => "OC",
        "AR" | "BO" | "BR" | "CL" | "CO" | "EC" | "FK" | "GF" | "GY" | "PE" | "PY" | "SR" | "UY" | "VE" => "SA",
        _ => return None,
    };
    Some(continent)
}

type Version = [Option<SystemTime>; 2];

static LOADED: Mutex<Option<(String, Version, Arc<Databases>)>> = Mutex::new(None);

/// The local GeoLite2 databases, reopened whenever `geoipupdate` replaces a file.
pub fn databases() -> Arc<Databases> {
    let path = laravel::config().section::<GeoLite>().path.clone();
    let dir = Path::new(&path);
    let version = [COUNTRY_FILE, ASN_FILE].map(|file| dir.join(file).metadata().and_then(|meta| meta.modified()).ok());

    let mut loaded = LOADED.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((loaded_path, loaded_version, databases)) = loaded.as_ref()
        && *loaded_path == path
        && *loaded_version == version
    {
        return databases.clone();
    }

    let databases = Arc::new(Databases::open(dir));
    *loaded = Some((path, version, databases.clone()));
    databases
}

fn open_database(path: &Path) -> Option<Reader<Vec<u8>>> {
    Reader::open_readfile(path)
        .inspect_err(|error| tracing::warn!(path = %path.display(), %error, "GeoLite2 database unavailable"))
        .ok()
}
