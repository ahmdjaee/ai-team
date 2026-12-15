//! Perintah yang boleh dipanggil halaman. Izinnya dibagi di `capabilities/`:
//! `status`, `retry`, `start_service` untuk splash; `notify`, `browse`, `read_clipboard_image`,
//! `write_clipboard_image` untuk UI dari layanan AI Team.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

use crate::link::{Link, Phase, Status};

const MAX_CLIPBOARD_BYTES: usize = 20 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardImage {
    pub name: String,
    pub mime: String,
    pub data_base64: String,
}

#[tauri::command]
pub fn status(link: State<'_, Link>) -> Status {
    link.status()
}

#[tauri::command]
pub fn retry(link: State<'_, Link>) {
    if link.status().phase != Phase::Online {
        link.wake();
    }
}

/// Jalankan layanan systemd milik pengguna (`systemctl --user start ai-team`, lihat README),
/// lalu langsung periksa lagi.
#[tauri::command]
pub async fn start_service(link: State<'_, Link>) -> Result<(), String> {
    let output = tauri::async_runtime::spawn_blocking(|| {
        Command::new("systemctl").args(["--user", "start", "ai-team"]).output()
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| format!("systemctl tidak bisa dijalankan: {error}"))?;
    link.wake();
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if stderr.is_empty() { format!("systemctl keluar dengan {}", output.status) } else { stderr })
}

/// Pilihan tema UI juga berlaku untuk dekorasi jendela; None kembali mengikuti sistem.
#[tauri::command]
pub fn set_theme(window: tauri::WebviewWindow, theme: Option<tauri::Theme>) -> Result<(), String> {
    window.set_theme(theme).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn browse(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("hanya tautan http(s) yang dibuka".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|error| error.to_string())
}

/// Baca gambar dari clipboard sistem (Wayland `wl-paste` atau X11 `xclip`).
/// WebKitGTK pada Linux sering menelan paste gambar di `<textarea>` tanpa memicu `clipboardData.files`,
/// jadi UI memanggil perintah ini sebagai cadangan saat tempel tidak membawa teks/berkas.
#[tauri::command]
pub async fn read_clipboard_image() -> Result<Option<ClipboardImage>, String> {
    tauri::async_runtime::spawn_blocking(read_clipboard_image_sync)
        .await
        .map_err(|error| error.to_string())?
}

/// Tulis gambar (PNG/image/*) ke clipboard sistem (`wl-copy` / `xclip`) supaya tombol Salin gambar
/// bekerja di WebKitGTK desktop yang tidak mendukung `navigator.clipboard.write` gambar secara penuh.
#[tauri::command]
pub async fn write_clipboard_image(data_base64: String, mime: String) -> Result<(), String> {
    let clean_mime = if mime.starts_with("image/") && mime.len() <= 64 { mime } else { "image/png".to_string() };
    let bytes = decode_base64(&data_base64)?;
    if bytes.is_empty() {
        return Err("data gambar kosong".into());
    }
    if bytes.len() > MAX_CLIPBOARD_BYTES {
        return Err("ukuran gambar melebihi batas 20 MB".into());
    }
    tauri::async_runtime::spawn_blocking(move || write_clipboard_image_sync(&bytes, &clean_mime))
        .await
        .map_err(|error| error.to_string())?
}

fn has_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
}

fn has_x11() -> bool {
    std::env::var_os("DISPLAY").is_some_and(|v| !v.is_empty())
}

const IMAGE_MIMES: &[(&str, &str)] = &[
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("image/gif", "gif"),
];

fn mime_for_ext(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

fn pick_image_mime(types: &str) -> Option<(&'static str, &'static str)> {
    let available: Vec<&str> = types.lines().map(str::trim).filter(|s| !s.is_empty()).collect();
    for &(mime, ext) in IMAGE_MIMES {
        if available.contains(&mime) {
            return Some((mime, ext));
        }
    }
    None
}

fn has_uri_list(types: &str) -> bool {
    types.lines().any(|line| line.trim() == "text/uri-list")
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn read_image_from_uri_list(raw: &str) -> Option<ClipboardImage> {
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some(rest) = trimmed.strip_prefix("file://") else { continue };
        let path_str = percent_decode(rest);
        let path = Path::new(&path_str);
        let Some(mime) = mime_for_ext(path) else { continue };
        let Ok(meta) = std::fs::metadata(path) else { continue };
        if !meta.is_file() || meta.len() == 0 || meta.len() as usize > MAX_CLIPBOARD_BYTES {
            continue;
        }
        let Ok(bytes) = std::fs::read(path) else { continue };
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "image.png".to_string());
        return Some(ClipboardImage {
            name,
            mime: mime.to_string(),
            data_base64: encode_base64(&bytes),
        });
    }
    None
}

fn run_capture(program: &str, args: &[&str]) -> Option<Vec<u8>> {
    let output = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() || output.stdout.is_empty() || output.stdout.len() > MAX_CLIPBOARD_BYTES {
        return None;
    }
    Some(output.stdout)
}

fn read_via_wayland() -> Option<ClipboardImage> {
    let types_bytes = run_capture("wl-paste", &["--list-types"])?;
    let types = String::from_utf8_lossy(&types_bytes);
    if let Some((mime, ext)) = pick_image_mime(&types) {
        if let Some(bytes) = run_capture("wl-paste", &["--no-newline", "--type", mime]) {
            return Some(ClipboardImage {
                name: format!("image.{ext}"),
                mime: mime.to_string(),
                data_base64: encode_base64(&bytes),
            });
        }
    }
    if has_uri_list(&types) {
        if let Some(uri_bytes) = run_capture("wl-paste", &["--no-newline", "--type", "text/uri-list"]) {
            return read_image_from_uri_list(&String::from_utf8_lossy(&uri_bytes));
        }
    }
    None
}

fn read_via_x11() -> Option<ClipboardImage> {
    let types_bytes = run_capture("xclip", &["-selection", "clipboard", "-t", "TARGETS", "-o"])?;
    let types = String::from_utf8_lossy(&types_bytes);
    if let Some((mime, ext)) = pick_image_mime(&types) {
        if let Some(bytes) = run_capture("xclip", &["-selection", "clipboard", "-t", mime, "-o"]) {
            return Some(ClipboardImage {
                name: format!("image.{ext}"),
                mime: mime.to_string(),
                data_base64: encode_base64(&bytes),
            });
        }
    }
    if has_uri_list(&types) {
        if let Some(uri_bytes) = run_capture("xclip", &["-selection", "clipboard", "-t", "text/uri-list", "-o"]) {
            return read_image_from_uri_list(&String::from_utf8_lossy(&uri_bytes));
        }
    }
    None
}

fn read_clipboard_image_sync() -> Result<Option<ClipboardImage>, String> {
    if has_wayland() {
        if let Some(img) = read_via_wayland() {
            return Ok(Some(img));
        }
    }
    if has_x11() {
        if let Some(img) = read_via_x11() {
            return Ok(Some(img));
        }
    }
    Ok(None)
}

fn pipe_to_command(program: &str, args: &[&str], bytes: &[u8]) -> Result<(), String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("{program} gagal dijalankan: {error}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(bytes).map_err(|error| format!("gagal menulis ke {program}: {error}"))?;
    }
    let status = child.wait().map_err(|error| format!("{program} gagal: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("{program} keluar dengan {status}"))
    }
}

fn write_clipboard_image_sync(bytes: &[u8], mime: &str) -> Result<(), String> {
    if has_wayland() && pipe_to_command("wl-copy", &["--type", mime], bytes).is_ok() {
        return Ok(());
    }
    if has_x11() {
        return pipe_to_command("xclip", &["-selection", "clipboard", "-t", mime, "-i"], bytes);
    }
    Err("clipboard sistem tidak tersedia (butuh wl-copy atau xclip)".into())
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode_base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64[((n >> 18) & 63) as usize] as char);
        out.push(B64[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { B64[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() / 4) * 3);
    let mut buf = 0u32;
    let mut bits = 0u32;
    for byte in input.bytes() {
        let val = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return Err("karakter base64 tidak sah".into()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_roundtrip() {
        for raw in [b"".as_slice(), b"a", b"ab", b"abc", b"hello world!", &[0, 1, 254, 255]] {
            let encoded = encode_base64(raw);
            let decoded = decode_base64(&encoded).expect("decode");
            assert_eq!(decoded, raw);
        }
    }

    #[test]
    fn pick_mime_prefers_png() {
        assert_eq!(pick_image_mime("text/plain\nimage/jpeg\nimage/png\n"), Some(("image/png", "png")));
        assert_eq!(pick_image_mime("text/plain\nimage/webp\n"), Some(("image/webp", "webp")));
        assert_eq!(pick_image_mime("text/plain\ntext/html\n"), None);
    }

    #[test]
    fn percent_decode_handles_spaces() {
        assert_eq!(percent_decode("/home/user/My%20Shot%201.png"), "/home/user/My Shot 1.png");
    }
}
