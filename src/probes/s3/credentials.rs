use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::json;

use crate::probes::ProbeOutcome;
use crate::sanitization::sanitize_evidence_json;

const MAX_SECRET_FILE_BYTES: u64 = 8 * 1024;

const ALLOWED_SECRET_ROOTS: &[&str] = &[
    "/etc/jagaserver/secrets",
    "/run/secrets",
    "/home/jagaserver/.config/jagaserver/secrets",
];

#[derive(Debug, Clone)]
pub struct S3Credentials {
    pub access_key_id: String,
    pub secret_access_key: String,
    pub session_token: Option<String>,
}

#[derive(Deserialize)]
struct RawS3SecretFile {
    access_key_id: Option<String>,
    secret_access_key: Option<String>,
    session_token: Option<String>,
}

fn credential_error(reason_code: &str, message: &str) -> ProbeOutcome {
    ProbeOutcome {
        status: "collector_error".to_owned(),
        reason_code: Some(reason_code.to_owned()),
        duration_ms: 0,
        metrics: json!({}),
        evidence: sanitize_evidence_json(json!({
            "error": message,
        })),
    }
}

#[expect(clippy::result_large_err, reason = "built once per probe, so boxing gains nothing")]
pub fn load(secret_reference: Option<&str>) -> Result<S3Credentials, ProbeOutcome> {
    load_with_roots(secret_reference, ALLOWED_SECRET_ROOTS)
}

#[expect(clippy::result_large_err, reason = "built once per probe, so boxing gains nothing")]
pub(crate) fn load_with_roots(
    secret_reference: Option<&str>,
    allowed_roots: &[&str],
) -> Result<S3Credentials, ProbeOutcome> {
    let raw_ref = secret_reference
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            credential_error(
                "S3_SECRET_REFERENCE_MISSING",
                "Server S3 belum memiliki secret_reference (file://).",
            )
        })?;

    let path_str = raw_ref.strip_prefix("file://").ok_or_else(|| {
        credential_error(
            "S3_SECRET_REFERENCE_INVALID",
            "secret_reference harus menggunakan skema file://.",
        )
    })?;

    let path = Path::new(path_str);
    if !path.is_absolute()
        || path_str.contains('\0')
        || path.components().any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(credential_error(
            "S3_SECRET_REFERENCE_INVALID",
            "Path secret_reference tidak valid.",
        ));
    }

    // Check symlink before canonicalizing so symlinks are explicitly rejected.
    let sym_meta = fs::symlink_metadata(path).map_err(|err| {
        if err.kind() == std::io::ErrorKind::NotFound {
            credential_error("S3_SECRET_FILE_MISSING", "File kredensial S3 tidak ditemukan.")
        } else {
            credential_error(
                "S3_SECRET_REFERENCE_INVALID",
                "Tidak dapat membaca metadata file kredensial S3.",
            )
        }
    })?;

    if sym_meta.file_type().is_symlink() || !sym_meta.file_type().is_file() {
        return Err(credential_error(
            "S3_SECRET_REFERENCE_INVALID",
            "File kredensial S3 tidak boleh berupa symlink atau direktori.",
        ));
    }

    let canonical_file = fs::canonicalize(path).map_err(|_| {
        credential_error(
            "S3_SECRET_REFERENCE_INVALID",
            "Gagal memvalidasi path kanonikal file kredensial S3.",
        )
    })?;

    let in_allowed_root = allowed_roots.iter().any(|root| {
        let root_path = PathBuf::from(root);
        let canonical_root = fs::canonicalize(&root_path).unwrap_or(root_path);
        canonical_file.starts_with(&canonical_root)
    });

    if !in_allowed_root {
        return Err(credential_error(
            "S3_SECRET_REFERENCE_INVALID",
            "File kredensial S3 berada di luar direktori root yang diizinkan.",
        ));
    }

    let mode = sym_meta.permissions().mode() & 0o777;
    if mode != 0o600 {
        return Err(credential_error(
            "S3_SECRET_PERMISSIONS",
            "Permission file kredensial S3 wajib 0600.",
        ));
    }

    if sym_meta.len() > MAX_SECRET_FILE_BYTES {
        return Err(credential_error(
            "S3_SECRET_INVALID_JSON",
            "Ukuran file kredensial S3 melebihi batas 8 KB.",
        ));
    }

    let raw_bytes = fs::read(&canonical_file)
        .map_err(|_| credential_error("S3_SECRET_FILE_MISSING", "Gagal membaca isi file kredensial S3."))?;

    let parsed: RawS3SecretFile = serde_json::from_slice(&raw_bytes)
        .map_err(|_| credential_error("S3_SECRET_INVALID_JSON", "Format JSON file kredensial S3 tidak valid."))?;

    let access_key_id = parsed
        .access_key_id
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            credential_error(
                "S3_SECRET_FIELDS_MISSING",
                "Field access_key_id tidak ditemukan atau kosong.",
            )
        })?;

    let secret_access_key = parsed
        .secret_access_key
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            credential_error(
                "S3_SECRET_FIELDS_MISSING",
                "Field secret_access_key tidak ditemukan atau kosong.",
            )
        })?;

    let session_token = parsed
        .session_token
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    Ok(S3Credentials {
        access_key_id,
        secret_access_key,
        session_token,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("jaga_s3_cred_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_secret(dir: &Path, name: &str, body: &str, mode: u32) -> PathBuf {
        let p = dir.join(name);
        fs::write(&p, body).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(mode)).unwrap();
        p
    }

    #[test]
    fn valid_0600_secret_loads() {
        let dir = make_temp_dir("ok");
        let p = write_secret(
            &dir,
            "idcloud.json",
            r#"{"access_key_id":"AKIAEXAMPLE","secret_access_key":"SECRETEXAMPLE","session_token":null}"#,
            0o600,
        );
        let root = dir.to_string_lossy().to_string();
        let ref_str = format!("file://{}", p.display());

        let creds = load_with_roots(Some(&ref_str), &[&root]).expect("should load");
        assert_eq!(creds.access_key_id, "AKIAEXAMPLE");
        assert_eq!(creds.secret_access_key, "SECRETEXAMPLE");
        assert!(creds.session_token.is_none());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_wrong_permissions() {
        let dir = make_temp_dir("perm");
        let p = write_secret(
            &dir,
            "idcloud.json",
            r#"{"access_key_id":"AKIAEXAMPLE","secret_access_key":"SECRETEXAMPLE"}"#,
            0o644,
        );
        let root = dir.to_string_lossy().to_string();
        let ref_str = format!("file://{}", p.display());

        let err = load_with_roots(Some(&ref_str), &[&root]).unwrap_err();
        assert_eq!(err.reason_code.as_deref(), Some("S3_SECRET_PERMISSIONS"));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_symlink() {
        let dir = make_temp_dir("sym");
        let target = write_secret(
            &dir,
            "real.json",
            r#"{"access_key_id":"AKIAEXAMPLE","secret_access_key":"SECRETEXAMPLE"}"#,
            0o600,
        );
        let link = dir.join("link.json");
        symlink(&target, &link).unwrap();

        let root = dir.to_string_lossy().to_string();
        let ref_str = format!("file://{}", link.display());
        let err = load_with_roots(Some(&ref_str), &[&root]).unwrap_err();
        assert_eq!(err.reason_code.as_deref(), Some("S3_SECRET_REFERENCE_INVALID"));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_outside_allowed_root() {
        let allowed = make_temp_dir("allowed");
        let outside = make_temp_dir("outside");
        let p = write_secret(
            &outside,
            "secret.json",
            r#"{"access_key_id":"AKIAEXAMPLE","secret_access_key":"SECRETEXAMPLE"}"#,
            0o600,
        );
        let allowed_root = allowed.to_string_lossy().to_string();
        let ref_str = format!("file://{}", p.display());

        let err = load_with_roots(Some(&ref_str), &[&allowed_root]).unwrap_err();
        assert_eq!(err.reason_code.as_deref(), Some("S3_SECRET_REFERENCE_INVALID"));

        let _ = fs::remove_dir_all(allowed);
        let _ = fs::remove_dir_all(outside);
    }

    #[test]
    fn rejects_invalid_json_and_missing_fields_and_oversized() {
        let dir = make_temp_dir("json");
        let root = dir.to_string_lossy().to_string();

        let bad_json = write_secret(&dir, "bad.json", "{not-json", 0o600);
        let err = load_with_roots(Some(&format!("file://{}", bad_json.display())), &[&root]).unwrap_err();
        assert_eq!(err.reason_code.as_deref(), Some("S3_SECRET_INVALID_JSON"));

        let missing_field = write_secret(&dir, "missing.json", r#"{"access_key_id":"A"}"#, 0o600);
        let err = load_with_roots(Some(&format!("file://{}", missing_field.display())), &[&root]).unwrap_err();
        assert_eq!(err.reason_code.as_deref(), Some("S3_SECRET_FIELDS_MISSING"));

        let big = "a".repeat(9000);
        let oversized = write_secret(&dir, "big.json", &big, 0o600);
        let err = load_with_roots(Some(&format!("file://{}", oversized.display())), &[&root]).unwrap_err();
        assert_eq!(err.reason_code.as_deref(), Some("S3_SECRET_INVALID_JSON"));

        let _ = fs::remove_dir_all(dir);
    }
}
