use chrono::{DateTime, Utc};
use quick_xml::Reader;
use quick_xml::events::Event;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3ObjectSummary {
    pub key: String,
    pub last_modified: DateTime<Utc>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3ListResult {
    pub is_truncated: bool,
    pub key_count: Option<usize>,
    pub next_continuation_token: Option<String>,
    pub objects: Vec<S3ObjectSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3ErrorResponse {
    pub code: Option<String>,
    pub message: Option<String>,
    pub request_id: Option<String>,
}

fn local_name(bytes: &[u8]) -> &str {
    let raw = std::str::from_utf8(bytes).unwrap_or("");
    raw.rsplit(':').next().unwrap_or(raw)
}

pub fn parse_list_bucket_result(xml: &str) -> Result<S3ListResult, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut saw_root = false;
    let mut is_truncated = false;
    let mut key_count: Option<usize> = None;
    let mut next_continuation_token: Option<String> = None;
    let mut objects = Vec::new();

    let mut in_contents = false;
    let mut current_tag = String::new();
    let mut current_text = String::new();

    let mut cur_key: Option<String> = None;
    let mut cur_modified: Option<DateTime<Utc>> = None;
    let mut cur_size: u64 = 0;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = local_name(e.name().as_ref()).to_owned();
                if tag == "ListBucketResult" {
                    saw_root = true;
                } else if tag == "Contents" {
                    in_contents = true;
                    cur_key = None;
                    cur_modified = None;
                    cur_size = 0;
                }
                current_tag = tag;
                current_text.clear();
            }
            Ok(Event::Text(e)) => {
                let unescaped = e.decode().map_err(|err| format!("XML decode error: {err}"))?;
                current_text.push_str(&unescaped);
            }
            Ok(Event::GeneralRef(e)) => {
                if let Some(ch) = e.resolve_char_ref().map_err(|err| err.to_string())? {
                    current_text.push(ch);
                } else {
                    match e.as_ref() {
                        b"amp" => current_text.push('&'),
                        b"lt" => current_text.push('<'),
                        b"gt" => current_text.push('>'),
                        b"quot" => current_text.push('"'),
                        b"apos" => current_text.push('\''),
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                let end_name = e.name();
                let tag = local_name(end_name.as_ref());
                let text = current_text.trim();
                if in_contents {
                    match tag {
                        "Key" => cur_key = Some(text.to_owned()),
                        "LastModified" => {
                            let parsed = DateTime::parse_from_rfc3339(text)
                                .map_err(|err| format!("Invalid LastModified '{text}': {err}"))?
                                .with_timezone(&Utc);
                            cur_modified = Some(parsed);
                        }
                        "Size" => {
                            cur_size = text
                                .parse::<u64>()
                                .map_err(|err| format!("Invalid Size '{text}': {err}"))?;
                        }
                        "Contents" => {
                            in_contents = false;
                            if let (Some(key), Some(last_modified)) = (cur_key.take(), cur_modified.take()) {
                                objects.push(S3ObjectSummary {
                                    key,
                                    last_modified,
                                    size_bytes: cur_size,
                                });
                            } else {
                                return Err("Contents element missing Key or LastModified".to_owned());
                            }
                        }
                        _ => {}
                    }
                } else {
                    match tag {
                        "IsTruncated" => is_truncated = text.eq_ignore_ascii_case("true"),
                        "KeyCount" => key_count = text.parse::<usize>().ok(),
                        "NextContinuationToken" if !text.is_empty() => {
                            next_continuation_token = Some(text.to_owned());
                        }
                        _ => {}
                    }
                }
                current_tag.clear();
                current_text.clear();
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => return Err(format!("XML parse error: {err}")),
        }
    }

    if !saw_root {
        return Err("Missing ListBucketResult root element".to_owned());
    }

    Ok(S3ListResult {
        is_truncated,
        key_count,
        next_continuation_token,
        objects,
    })
}

pub fn parse_error_xml(xml: &str) -> S3ErrorResponse {
    let mut reader = Reader::from_str(xml);
    let mut current_tag = String::new();
    let mut current_text = String::new();
    let mut out = S3ErrorResponse {
        code: None,
        message: None,
        request_id: None,
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                current_tag = local_name(e.name().as_ref()).to_owned();
                current_text.clear();
            }
            Ok(Event::Text(e)) => {
                if let Ok(t) = e.decode() {
                    current_text.push_str(&t);
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if let Ok(Some(ch)) = e.resolve_char_ref() {
                    current_text.push(ch);
                } else {
                    match e.as_ref() {
                        b"amp" => current_text.push('&'),
                        b"lt" => current_text.push('<'),
                        b"gt" => current_text.push('>'),
                        b"quot" => current_text.push('"'),
                        b"apos" => current_text.push('\''),
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                let end_name = e.name();
                let tag = local_name(end_name.as_ref());
                let val = current_text.trim();
                if !val.is_empty() && tag == current_tag {
                    match tag {
                        "Code" => out.code = Some(val.to_owned()),
                        "Message" => out.message = Some(val.to_owned()),
                        "RequestId" => out.request_id = Some(val.to_owned()),
                        _ => {}
                    }
                }
                current_tag.clear();
                current_text.clear();
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_empty_list_bucket_result() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
            <Name>serverekauto</Name>
            <Prefix>ciputat/db/</Prefix>
            <KeyCount>0</KeyCount>
            <MaxKeys>10</MaxKeys>
            <IsTruncated>false</IsTruncated>
        </ListBucketResult>"#;

        let res = parse_list_bucket_result(xml).expect("should parse empty");
        assert!(!res.is_truncated);
        assert_eq!(res.key_count, Some(0));
        assert!(res.objects.is_empty());
    }

    #[test]
    fn parses_objects_with_xml_escapes_and_namespace() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <s3:ListBucketResult xmlns:s3="http://s3.amazonaws.com/doc/2006-03-01/">
            <s3:IsTruncated>true</s3:IsTruncated>
            <s3:NextContinuationToken>1ueG9GK30=</s3:NextContinuationToken>
            <s3:KeyCount>1</s3:KeyCount>
            <s3:Contents>
                <s3:Key>ciputat/db/backup&amp;test&lt;1&gt;%20.sql.gz</s3:Key>
                <s3:LastModified>2026-12-09T15:31:02.000Z</s3:LastModified>
                <s3:Size>32400000</s3:Size>
            </s3:Contents>
        </s3:ListBucketResult>"#;

        let res = parse_list_bucket_result(xml).expect("should parse");
        assert!(res.is_truncated);
        assert_eq!(res.next_continuation_token.as_deref(), Some("1ueG9GK30="));
        assert_eq!(res.objects.len(), 1);
        assert_eq!(res.objects[0].key, "ciputat/db/backup&test<1>%20.sql.gz");
        assert_eq!(res.objects[0].size_bytes, 32_400_000);
    }

    #[test]
    fn parses_s3_error_xml() {
        let xml = r#"<Error>
            <Code>InvalidAccessKeyId</Code>
            <Message>The AWS Access Key Id you provided does not exist in our records.</Message>
            <RequestId>4442587FB7D0A2F9</RequestId>
        </Error>"#;

        let err = parse_error_xml(xml);
        assert_eq!(err.code.as_deref(), Some("InvalidAccessKeyId"));
        assert_eq!(err.request_id.as_deref(), Some("4442587FB7D0A2F9"));
        assert!(err.message.unwrap().contains("does not exist"));
    }

    #[test]
    fn rejects_invalid_xml() {
        let err = parse_list_bucket_result("<html>not xml</html>").unwrap_err();
        assert!(err.contains("Missing ListBucketResult"));
    }
}
