use laravel::config::Section;

#[derive(Debug, Clone, Section)]
pub struct Sentry {
    #[env("SENTRY_DSN")]
    pub dsn: Option<String>,
}

#[derive(Debug, Clone, Section)]
pub struct GeoLite {
    /// Folder that `geoipupdate` writes the GeoLite2 Country and ASN databases to.
    #[env("GEOLITE_PATH", default = "/usr/share/GeoIP")]
    pub path: String,
}
