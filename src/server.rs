// Embedded Rust HTTP + WebSocket Server (Axum 0.8 + Tokio + rust-embed)
// 100% API-compatible with Seedreal Shader Studio's local server (SDR 8-Bit & HDR10/HLG 10-Bit MP4 export).
// Binds strictly to 127.0.0.1 and embeds the entire web frontend inside the executable.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{Mutex, OnceCell};

use crate::ffmpeg::{
    apply_no_window_tokio, build_ffmpeg_args, probe_ffmpeg_caps, probe_output_json,
    resolve_encoder, EncodeParams, FfmpegCaps,
};

#[derive(Embed)]
#[folder = "frontend/"]
pub struct FrontendAssets;

#[derive(Clone)]
pub struct ServerState {
    pub caps: Arc<OnceCell<FfmpegCaps>>,
    pub exports_dir: PathBuf,
    pub temp_dir: PathBuf,
    pub jobs: Arc<Mutex<HashMap<String, Arc<Mutex<ExportJob>>>>>,
    pub port: u16,
}

pub struct ExportJob {
    pub id: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub pixfmt: String,
    pub hdr: String,
    pub hdr_peak: u32,
    pub quality: String,
    pub encoder: String,
    pub bitrate_kbps: u32,
    pub stereo_mode: Option<String>,
    pub name: String,
    pub final_path: PathBuf,
    pub part_path: PathBuf,
    pub audio_path: Option<PathBuf>,
    pub frames: u64,
    pub expected: u64,
    pub started: Instant,
    pub finished: bool,
    pub child: Option<Child>,
    pub stdin: Option<ChildStdin>,
    pub stderr_buf: Arc<Mutex<String>>,
}

impl ExportJob {
    fn frame_bytes(&self) -> usize {
        let pixels = (self.width as usize) * (self.height as usize);
        match self.pixfmt.as_str() {
            "p010le" => pixels * 3,
            "yuv420p" => (pixels * 3) / 2,
            _ => pixels * 4,
        }
    }

    fn ensure_started(&mut self, caps: &FfmpegCaps) -> Result<(), String> {
        if self.child.is_some() {
            return Ok(());
        }
        let ffmpeg = caps
            .ffmpeg_path
            .as_ref()
            .ok_or_else(|| "FFmpeg wurde nicht gefunden.".to_string())?;
        let params = EncodeParams {
            width: self.width,
            height: self.height,
            fps: self.fps,
            pixfmt: &self.pixfmt,
            hdr: &self.hdr,
            hdr_peak: self.hdr_peak,
            quality: &self.quality,
            encoder: &self.encoder,
            bitrate_kbps: self.bitrate_kbps,
            stereo_mode: self.stereo_mode.as_deref(),
            audio_path: self.audio_path.as_deref(),
            expected_frames: self.expected,
            part_path: &self.part_path,
            hdr_meta: caps.hdr_meta,
            has_nvenc: caps.encoders.nvenc,
        };
        let args = build_ffmpeg_args(&params);
        let mut cmd = Command::new(ffmpeg);
        apply_no_window_tokio(&mut cmd);
        cmd.args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("FFmpeg konnte nicht gestartet werden: {e}"))?;
        let stdin = child.stdin.take();
        if let Some(mut stderr) = child.stderr.take() {
            let sink = Arc::clone(&self.stderr_buf);
            tokio::spawn(async move {
                let mut tmp = [0u8; 4096];
                while let Ok(n) = stderr.read(&mut tmp).await {
                    if n == 0 {
                        break;
                    }
                    let chunk = String::from_utf8_lossy(&tmp[..n]);
                    let mut guard = sink.lock().await;
                    guard.push_str(&chunk);
                    if guard.len() > 20_000 {
                        let cut = guard.len() - 20_000;
                        guard.drain(..cut);
                    }
                }
            });
        }
        self.stdin = stdin;
        self.child = Some(child);
        Ok(())
    }

    fn cleanup_temp(&self) {
        let _ = std::fs::remove_file(&self.part_path);
        if let Some(a) = &self.audio_path {
            let _ = std::fs::remove_file(a);
        }
    }
}

pub fn resolve_exports_dir() -> PathBuf {
    // Prefer an "exports" folder right next to the executable (matching the web version)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join("exports");
            if std::fs::create_dir_all(&candidate).is_ok() {
                let probe = candidate.join(".write_probe");
                if std::fs::write(&probe, b"").is_ok() {
                    let _ = std::fs::remove_file(&probe);
                    return candidate;
                }
            }
        }
    }
    let fallback = dirs::video_dir()
        .or_else(dirs::document_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("Seedreal Shader Studio");
    let _ = std::fs::create_dir_all(&fallback);
    fallback
}

pub fn resolve_temp_dir() -> PathBuf {
    let dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("SeedrealShaderStudio")
        .join("temp");
    let _ = std::fs::create_dir_all(&dir);
    // Clean up any leftover temp files from interrupted exports
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".part.mp4") || name.ends_with(".wav") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    dir
}

/// Binds a localhost TCP listener, preferring fixed port 41990 so WebView2 localStorage/IndexedDB
/// keep the exact same origin across every app restart.
pub async fn bind_local_listener() -> Result<(TcpListener, u16), String> {
    for port in 41990u16..=41999 {
        if let Ok(l) = TcpListener::bind(("127.0.0.1", port)).await {
            return Ok((l, port));
        }
    }
    let l = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("Local server bind failed: {e}"))?;
    let port = l
        .local_addr()
        .map_err(|e| format!("Local addr error: {e}"))?
        .port();
    Ok((l, port))
}

pub fn create_state(port: u16) -> ServerState {
    let caps = Arc::new(OnceCell::new());
    // Probe FFmpeg & GPU encoders immediately in the background while WebView2 boots
    let caps_bg = Arc::clone(&caps);
    tokio::spawn(async move {
        let probed = tokio::task::spawn_blocking(probe_ffmpeg_caps)
            .await
            .unwrap_or_default();
        let _ = caps_bg.set(probed);
    });

    ServerState {
        caps,
        exports_dir: resolve_exports_dir(),
        temp_dir: resolve_temp_dir(),
        jobs: Arc::new(Mutex::new(HashMap::new())),
        port,
    }
}

pub async fn get_caps(state: &ServerState) -> FfmpegCaps {
    state
        .caps
        .get_or_init(|| async {
            tokio::task::spawn_blocking(probe_ffmpeg_caps)
                .await
                .unwrap_or_default()
        })
        .await
        .clone()
}

pub async fn shutdown_all_jobs(state: &ServerState) {
    let list: Vec<Arc<Mutex<ExportJob>>> = {
        let mut map = state.jobs.lock().await;
        map.drain().map(|(_, v)| v).collect()
    };
    for job_arc in list {
        let mut job = job_arc.lock().await;
        job.stdin.take();
        if let Some(mut child) = job.child.take() {
            let _ = child.kill().await;
        }
        if !job.finished {
            job.cleanup_temp();
        }
    }
}

pub fn build_router(state: ServerState) -> Router {
    Router::new()
        .route("/api/health", get(api_health))
        .route("/api/export/start", post(api_export_start))
        .route(
            "/api/export/{id}/audio",
            post(api_export_audio).layer(DefaultBodyLimit::max(512 * 1024 * 1024)),
        )
        .route(
            "/api/export/{id}/frames",
            post(api_export_frames).layer(DefaultBodyLimit::max(256 * 1024 * 1024)),
        )
        .route("/api/export/{id}/stream", get(api_export_stream))
        .route("/api/export/{id}/finish", post(api_export_finish))
        .route("/api/export/{id}/cancel", post(api_export_cancel))
        .route("/api/export/{id}/file", get(api_export_file))
        .route("/", get(serve_index))
        .route("/{*path}", get(serve_static))
        .with_state(state)
}

fn is_trusted_request(headers: &HeaderMap, port: u16) -> bool {
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = [
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    if !allowed.iter().any(|a| a == &host) {
        return false;
    }
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        let o = origin.to_ascii_lowercase();
        if o == "null" {
            return false;
        }
        let stripped = o.strip_prefix("http://").unwrap_or(&o);
        if !allowed.iter().any(|a| a == stripped) {
            return false;
        }
    }
    if let Some(sfs) = headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()) {
        if sfs.eq_ignore_ascii_case("cross-site") {
            return false;
        }
    }
    true
}

fn json_err(code: StatusCode, msg: impl Into<String>) -> Response {
    (
        code,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "error": msg.into() })),
    )
        .into_response()
}

fn mime_for(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "text/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else {
        mime_guess::from_path(path)
            .first_raw()
            .unwrap_or("application/octet-stream")
    }
}

async fn serve_index(State(state): State<ServerState>, headers: HeaderMap) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }
    serve_asset("index.html")
}

async fn serve_static(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(path): AxumPath<String>,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }
    let clean = path.trim_start_matches('/');
    if clean.is_empty() {
        return serve_asset("index.html");
    }
    if clean.contains("..") {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }
    serve_asset(clean)
}

fn serve_asset(path: &str) -> Response {
    match FrontendAssets::get(path) {
        Some(file) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, mime_for(path)),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            file.data.into_owned(),
        )
            .into_response(),
        None => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}

async fn api_health(State(state): State<ServerState>, headers: HeaderMap) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let caps = get_caps(&state).await;
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "app": "seedreal-shader",
            "version": "1.1.0",
            "ffmpeg": caps.has_ffmpeg(),
            "encoders": caps.encoders,
            "features": ["yuv420p", "p010le", "hdr10", "hlg", "framestream", "bitrate"],
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartExportReq {
    width: f64,
    height: f64,
    fps: u32,
    duration: f64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    quality: Option<String>,
    #[serde(default)]
    encoder: Option<String>,
    #[serde(default)]
    pixfmt: Option<String>,
    #[serde(default)]
    bitrate: Option<f64>,
    #[serde(default)]
    stereo_mode: Option<String>,
    #[serde(default)]
    hdr: Option<String>,
    #[serde(default)]
    hdr_codec: Option<String>,
    #[serde(default)]
    hdr_peak: Option<f64>,
}

fn safe_name(s: Option<&str>) -> String {
    let raw = s.unwrap_or("seedreal");
    let mut out = String::with_capacity(raw.len());
    let mut last_dash = false;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    let clipped: String = trimmed.chars().take(80).collect();
    if clipped.is_empty() {
        "seedreal".to_string()
    } else {
        clipped
    }
}

fn new_job_id() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut x = nanos ^ n.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    x ^= x >> 30;
    x = x.wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x ^= x >> 27;
    x = x.wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^= x >> 31;
    format!("{:012x}", x & 0xffff_ffff_ffff)
}

async fn api_export_start(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(body): Json<StartExportReq>,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let caps = get_caps(&state).await;
    if !caps.has_ffmpeg() {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, "FFmpeg wurde nicht gefunden.");
    }

    let width = body.width.round() as i64;
    let height = body.height.round() as i64;
    if !(16..=4096).contains(&width) || !(16..=4096).contains(&height) || width % 2 != 0 || height % 2 != 0 {
        return json_err(StatusCode::BAD_REQUEST, "Ungültige Auflösung");
    }
    let width = width as u32;
    let height = height as u32;

    if ![24, 25, 30, 50, 60].contains(&body.fps) || !(body.duration > 0.0 && body.duration <= 900.0) {
        return json_err(StatusCode::BAD_REQUEST, "Ungültige Zeit/FPS");
    }

    let hdr = match body.hdr.as_deref() {
        Some("hdr10") => "hdr10",
        Some("hlg") => "hlg",
        _ => "sdr",
    };
    let hdr_codec = match body.hdr_codec.as_deref() {
        Some("av1") => "av1",
        _ => "hevc",
    };
    let hdr_peak = (body.hdr_peak.unwrap_or(1000.0).round() as i64).clamp(400, 4000) as u32;
    let req_enc = body.encoder.as_deref().unwrap_or("auto");

    let Some(encoder) = resolve_encoder(req_enc, hdr, hdr_codec, &caps.encoders) else {
        let msg = if hdr != "sdr" {
            "Kein 10-Bit HDR-Encoder (HEVC/AV1) verfügbar."
        } else {
            "Kein H.264 Encoder verfügbar."
        };
        return json_err(StatusCode::BAD_REQUEST, msg);
    };

    let id = new_job_id();
    let stamp = Utc::now().format("%Y-%m-%dT%H-%M-%S").to_string();
    let name = format!("{}-{stamp}.mp4", safe_name(body.name.as_deref()));
    let pixfmt = if hdr != "sdr" {
        "p010le"
    } else if body.pixfmt.as_deref() == Some("yuv420p") && width % 8 == 0 {
        "yuv420p"
    } else {
        "rgba"
    };
    let bitrate_kbps = match body.bitrate {
        Some(b) if b > 0.0 => (b.round() as u32).clamp(300, 200_000),
        _ => 0,
    };
    let stereo_mode = match body.stereo_mode.as_deref() {
        Some("sbs") => Some("sbs".to_string()),
        Some("tb") => Some("tb".to_string()),
        _ => None,
    };
    let expected = (body.duration * body.fps as f64).round().max(1.0) as u64;
    let _ = std::fs::create_dir_all(&state.exports_dir);
    let _ = std::fs::create_dir_all(&state.temp_dir);

    let job = ExportJob {
        id: id.clone(),
        width,
        height,
        fps: body.fps,
        pixfmt: pixfmt.to_string(),
        hdr: hdr.to_string(),
        hdr_peak,
        quality: body.quality.unwrap_or_else(|| "high".to_string()),
        encoder: encoder.to_string(),
        bitrate_kbps,
        stereo_mode,
        name: name.clone(),
        final_path: state.exports_dir.join(&name),
        part_path: state.temp_dir.join(format!("{id}.part.mp4")),
        audio_path: None,
        frames: 0,
        expected,
        started: Instant::now(),
        finished: false,
        child: None,
        stdin: None,
        stderr_buf: Arc::new(Mutex::new(String::new())),
    };

    state
        .jobs
        .lock()
        .await
        .insert(id.clone(), Arc::new(Mutex::new(job)));

    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "id": id,
            "name": name,
            "frames": expected,
            "encoder": encoder,
            "pixfmt": pixfmt,
            "hdr": hdr,
        })),
    )
        .into_response()
}

async fn api_export_audio(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    body: Bytes,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Some(job_arc) = state.jobs.lock().await.get(&id).cloned() else {
        return json_err(StatusCode::NOT_FOUND, "Export-Job nicht gefunden");
    };
    let caps = get_caps(&state).await;

    let mut job = job_arc.lock().await;
    if body.len() > 44 {
        let wav_path = state.temp_dir.join(format!("{}.wav", job.id));
        if let Err(e) = tokio::fs::write(&wav_path, &body).await {
            return json_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Audio-Fehler: {e}"));
        }
        job.audio_path = Some(wav_path);
    }
    if let Err(e) = job.ensure_started(&caps) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    (StatusCode::OK, [(header::CACHE_CONTROL, "no-store")], Json(json!({ "ok": true }))).into_response()
}

#[derive(Deserialize)]
struct FramesQuery {
    count: Option<u64>,
}

async fn api_export_frames(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<FramesQuery>,
    body: Bytes,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Some(job_arc) = state.jobs.lock().await.get(&id).cloned() else {
        return json_err(StatusCode::NOT_FOUND, "Export-Job nicht gefunden");
    };
    let caps = get_caps(&state).await;
    let count = q.count.unwrap_or(1).max(1);

    let (frame_bytes, mut stdin, stderr_arc) = {
        let mut job = job_arc.lock().await;
        if let Err(e) = job.ensure_started(&caps) {
            return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
        }
        let fb = job.frame_bytes();
        let Some(stdin) = job.stdin.take() else {
            return json_err(StatusCode::INTERNAL_SERVER_ERROR, "FFmpeg Pipe geschlossen");
        };
        (fb, stdin, Arc::clone(&job.stderr_buf))
    };

    let expected_bytes = frame_bytes * (count as usize);
    if body.len() != expected_bytes {
        let mut job = job_arc.lock().await;
        job.stdin = Some(stdin);
        return json_err(
            StatusCode::BAD_REQUEST,
            format!("Erwartet {expected_bytes} Bytes, erhalten {}", body.len()),
        );
    }

    if let Err(e) = stdin.write_all(&body).await {
        let detail = stderr_arc.lock().await.clone();
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("FFmpeg Pipe-Fehler: {e}"), "detail": tail_str(&detail, 1500) })),
        )
            .into_response();
    }

    let mut job = job_arc.lock().await;
    job.stdin = Some(stdin);
    job.frames += count;
    let frames = job.frames;
    (StatusCode::OK, [(header::CACHE_CONTROL, "no-store")], Json(json!({ "frames": frames }))).into_response()
}

async fn api_export_stream(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    ws: WebSocketUpgrade,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }
    let Some(job_arc) = state.jobs.lock().await.get(&id).cloned() else {
        return (StatusCode::NOT_FOUND, "Export-Job nicht gefunden").into_response();
    };
    ws.max_message_size(128 * 1024 * 1024)
        .max_frame_size(128 * 1024 * 1024)
        .on_upgrade(move |socket| handle_frame_stream(socket, state, job_arc))
}

async fn handle_frame_stream(mut socket: WebSocket, state: ServerState, job_arc: Arc<Mutex<ExportJob>>) {
    let caps = get_caps(&state).await;
    let (frame_bytes, expected_frames, mut stdin, stderr_arc) = {
        let mut job = job_arc.lock().await;
        if let Err(e) = job.ensure_started(&caps) {
            let _ = socket
                .send(Message::Text(json!({ "error": e }).to_string().into()))
                .await;
            let _ = socket.send(Message::Close(None)).await;
            return;
        }
        let Some(stdin) = job.stdin.take() else {
            let _ = socket
                .send(Message::Text(
                    json!({ "error": "FFmpeg Pipe bereits aktiv oder geschlossen" })
                        .to_string()
                        .into(),
                ))
                .await;
            let _ = socket.send(Message::Close(None)).await;
            return;
        };
        (job.frame_bytes(), job.expected, stdin, Arc::clone(&job.stderr_buf))
    };

    let max_bytes = (frame_bytes as u64) * expected_frames;
    let mut bytes_received: u64 = 0;
    let mut completed_frames: u64 = 0;

    while let Some(Ok(msg)) = socket.recv().await {
        match msg {
            Message::Binary(data) => {
                bytes_received += data.len() as u64;
                if bytes_received > max_bytes {
                    let err_msg = format!("Zu viele Videodaten (> {expected_frames} Frames)");
                    let _ = socket
                        .send(Message::Text(json!({ "error": err_msg }).to_string().into()))
                        .await;
                    break;
                }
                if let Err(e) = stdin.write_all(&data).await {
                    let detail = stderr_arc.lock().await.clone();
                    let _ = socket
                        .send(Message::Text(
                            json!({
                                "error": format!("FFmpeg Pipe-Fehler: {e}"),
                                "detail": tail_str(&detail, 1500),
                            })
                            .to_string()
                            .into(),
                        ))
                        .await;
                    break;
                }
                let f = bytes_received / (frame_bytes as u64);
                if f > completed_frames {
                    completed_frames = f;
                    {
                        let mut job = job_arc.lock().await;
                        job.frames = completed_frames;
                    }
                    if socket
                        .send(Message::Text(json!({ "frames": completed_frames }).to_string().into()))
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
            }
            Message::Text(text) => {
                if text.as_str() == "end" {
                    let _ = stdin.flush().await;
                    if bytes_received != max_bytes {
                        let got = bytes_received as f64 / (frame_bytes.max(1) as f64);
                        let err_msg = format!("Erwartet {expected_frames} Frames, erhalten {got:.2}");
                        let _ = socket
                            .send(Message::Text(json!({ "error": err_msg }).to_string().into()))
                            .await;
                    } else {
                        let _ = socket
                            .send(Message::Text(
                                json!({ "done": true, "frames": completed_frames })
                                    .to_string()
                                    .into(),
                            ))
                            .await;
                    }
                    break;
                }
            }
            Message::Ping(p) => {
                let _ = socket.send(Message::Pong(p)).await;
            }
            Message::Close(_) => break,
            Message::Pong(_) => {}
        }
    }

    // Close stdin cleanly once stream finishes (so finish() can await FFmpeg completion)
    drop(stdin);
    let _ = socket.send(Message::Close(None)).await;
}

#[derive(Serialize)]
struct FinishResp {
    name: String,
    path: String,
    size: u64,
    frames: u64,
    seconds: f64,
    encoder: String,
    hdr: String,
    probe: Option<Value>,
}

async fn api_export_finish(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Some(job_arc) = state.jobs.lock().await.get(&id).cloned() else {
        return json_err(StatusCode::NOT_FOUND, "Export-Job nicht gefunden");
    };
    let caps = get_caps(&state).await;

    // Close stdin and take child handle so we don't hold the job lock while FFmpeg finalizes
    let (mut child, stderr_arc) = {
        let mut job = job_arc.lock().await;
        job.stdin.take();
        let Some(child) = job.child.take() else {
            return json_err(StatusCode::BAD_REQUEST, "Keine Frames empfangen");
        };
        (child, Arc::clone(&job.stderr_buf))
    };

    let status = match child.wait().await {
        Ok(s) => s,
        Err(e) => {
            let job = job_arc.lock().await;
            job.cleanup_temp();
            state.jobs.lock().await.remove(&id);
            return json_err(StatusCode::INTERNAL_SERVER_ERROR, format!("FFmpeg Fehler: {e}"));
        }
    };

    if !status.success() {
        let detail = stderr_arc.lock().await.clone();
        {
            let job = job_arc.lock().await;
            job.cleanup_temp();
        }
        state.jobs.lock().await.remove(&id);
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({
                "error": "FFmpeg Fehler",
                "detail": tail_str(&detail, 2000),
            })),
        )
            .into_response();
    }

    let (part_path, final_path, audio_path, name, frames, seconds, encoder, hdr) = {
        let mut job = job_arc.lock().await;
        job.finished = true;
        (
            job.part_path.clone(),
            job.final_path.clone(),
            job.audio_path.clone(),
            job.name.clone(),
            job.frames,
            job.started.elapsed().as_secs_f64(),
            job.encoder.clone(),
            job.hdr.clone(),
        )
    };

    if let Err(e) = move_file(&part_path, &final_path).await {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Zieldatei konnte nicht gespeichert werden: {e}"),
        );
    }
    if let Some(a) = audio_path {
        let _ = tokio::fs::remove_file(a).await;
    }

    let size = tokio::fs::metadata(&final_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);
    let ffprobe = caps.ffprobe_path.clone();
    let probe_target = final_path.clone();
    let probe = tokio::task::spawn_blocking(move || probe_output_json(ffprobe.as_deref(), &probe_target))
        .await
        .ok()
        .flatten();

    let resp = FinishResp {
        name,
        path: final_path.to_string_lossy().into_owned(),
        size,
        frames,
        seconds,
        encoder,
        hdr,
        probe,
    };
    (StatusCode::OK, [(header::CACHE_CONTROL, "no-store")], Json(resp)).into_response()
}

async fn api_export_cancel(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Some(job_arc) = state.jobs.lock().await.remove(&id) else {
        return json_err(StatusCode::NOT_FOUND, "Export-Job nicht gefunden");
    };
    let mut job = job_arc.lock().await;
    job.stdin.take();
    if let Some(mut child) = job.child.take() {
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
    job.cleanup_temp();
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "cancelled": true })),
    )
        .into_response()
}

async fn api_export_file(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !is_trusted_request(&headers, state.port) {
        return json_err(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Some(job_arc) = state.jobs.lock().await.get(&id).cloned() else {
        return json_err(StatusCode::NOT_FOUND, "Export-Job nicht gefunden");
    };
    let (finished, final_path, name) = {
        let job = job_arc.lock().await;
        (job.finished, job.final_path.clone(), job.name.clone())
    };
    if !finished {
        return json_err(StatusCode::BAD_REQUEST, "Export nicht abgeschlossen");
    }
    match tokio::fs::read(&final_path).await {
        Ok(bytes) => {
            let disp = format!("attachment; filename=\"{name}\"");
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, "video/mp4".to_string()),
                    (header::CONTENT_DISPOSITION, disp),
                    (header::CACHE_CONTROL, "no-store".to_string()),
                ],
                bytes,
            )
                .into_response()
        }
        Err(e) => json_err(StatusCode::NOT_FOUND, format!("Datei nicht gefunden: {e}")),
    }
}

async fn move_file(src: &Path, dst: &Path) -> Result<(), String> {
    if tokio::fs::rename(src, dst).await.is_ok() {
        return Ok(());
    }
    // Cross-volume fallback (e.g. C:\Users\...\temp -> D:\...\exports)
    tokio::fs::copy(src, dst).await.map_err(|e| e.to_string())?;
    let _ = tokio::fs::remove_file(src).await;
    Ok(())
}

fn tail_str(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut idx = s.len() - max_bytes;
    while !s.is_char_boundary(idx) && idx < s.len() {
        idx += 1;
    }
    s[idx..].to_string()
}
