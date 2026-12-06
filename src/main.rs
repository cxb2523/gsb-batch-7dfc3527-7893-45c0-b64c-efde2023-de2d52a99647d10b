// Seedreal Shader Studio — Standalone Tauri 2 Desktop Application
// Embeds the full Seedreal WebApp (WebGL2 + WebGPU Live HDR Preview + C++ Web Audio Synth)
// together with a native Rust HTTP/WebSocket + FFmpeg GPU export server into a single .exe.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ffmpeg;
mod server;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::webview::DownloadEvent;
use tauri::window::Color;
use tauri::{RunEvent, WebviewUrl, WebviewWindowBuilder};

fn webview_data_dir() -> PathBuf {
    let dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("SeedrealShaderStudio")
        .join("WebView2");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn handle_download_dialog(suggested: &mut PathBuf) -> bool {
    let file_name = suggested
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("seedreal-export")
        .to_string();
    let ext = suggested
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut dialog = rfd::FileDialog::new().set_file_name(&file_name);
    if let Some(dir) = dirs::download_dir().or_else(dirs::document_dir) {
        dialog = dialog.set_directory(dir);
    }
    dialog = match ext.as_str() {
        "png" => dialog.add_filter("PNG Image", &["png"]),
        "wav" => dialog.add_filter("WAV Audio (24-bit)", &["wav"]),
        "mp4" => dialog.add_filter("MP4 Video", &["mp4"]),
        "html" => dialog.add_filter("Standalone HTML Demo", &["html"]),
        "json" => dialog.add_filter("Seedreal Project", &["json"]),
        _ => dialog,
    };

    if let Some(chosen) = dialog.save_file() {
        *suggested = chosen;
        true
    } else {
        false
    }
}

fn main() {
    let rt = Arc::new(
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("Failed to initialize Tokio runtime"),
    );

    let (server_state, port) = rt.block_on(async {
        let (listener, port) = server::bind_local_listener()
            .await
            .expect("Failed to bind local server");
        let state = server::create_state(port);
        let router = server::build_router(state.clone());
        tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });
        (state, port)
    });

    let app_url = format!("http://127.0.0.1:{port}/");
    let data_dir = webview_data_dir();
    let state_for_exit = server_state.clone();
    let rt_for_exit = Arc::clone(&rt);

    let app = tauri::Builder::default()
        .setup(move |app| {
            let url = app_url.parse().expect("Valid localhost URL");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Seedreal Shader Studio")
                .inner_size(1480.0, 900.0)
                .min_inner_size(1024.0, 680.0)
                .center()
                .background_color(Color(11, 10, 9, 255))
                .data_directory(data_dir)
                // Let HTML5 drag-and-drop (MP3/WAV/FLAC/OGG/JSON) work natively in the WebView
                .disable_drag_drop_handler()
                .additional_browser_args(
                    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required",
                )
                .on_download(|_webview, event| match event {
                    DownloadEvent::Requested { destination, .. } => handle_download_dialog(destination),
                    _ => true,
                })
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Failed to build Seedreal Shader Studio desktop app");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            rt_for_exit.block_on(server::shutdown_all_jobs(&state_for_exit));
        }
    });
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use crate::ffmpeg::{build_ffmpeg_args, resolve_encoder, EncodeParams, Encoders};
    use crate::server::{bind_local_listener, build_router, create_state, FrontendAssets};

    #[test]
    fn embedded_frontend_has_all_core_files() {
        let required = [
            "index.html",
            "style.css",
            "assets/logo.svg",
            "src/app.js",
            "src/studio.js",
            "src/render/renderer.js",
            "src/render/hdrDisplay.js",
            "src/render/hdrPng.js",
            "src/audio/synth.js",
            "src/audio/analyzer.js",
            "src/audio/player.js",
            "src/shader/generator.js",
            "src/core/recipe.js",
            "src/core/i18n.js",
        ];
        for path in required {
            let asset = FrontendAssets::get(path);
            assert!(asset.is_some(), "Missing embedded asset: {path}");
            assert!(!asset.unwrap().data.is_empty(), "Empty asset: {path}");
        }
    }

    #[test]
    fn encoder_resolution_and_hdr_ffmpeg_args_match_spec() {
        let full = Encoders {
            x264: true,
            nvenc: true,
            x265: true,
            hevc_nvenc: true,
            svtav1: true,
            av1_nvenc: true,
        };
        assert_eq!(resolve_encoder("auto", "sdr", "hevc", &full), Some("nvenc"));
        assert_eq!(resolve_encoder("x264", "sdr", "hevc", &full), Some("x264"));
        assert_eq!(resolve_encoder("auto", "hdr10", "hevc", &full), Some("hevc_nvenc"));
        assert_eq!(resolve_encoder("auto", "hdr10", "av1", &full), Some("av1_nvenc"));
        assert_eq!(resolve_encoder("x264", "hdr10", "hevc", &full), Some("x265"));
        assert_eq!(resolve_encoder("x264", "hlg", "av1", &full), Some("svtav1"));

        let hdr_args = build_ffmpeg_args(&EncodeParams {
            width: 3840,
            height: 2160,
            fps: 60,
            pixfmt: "p010le",
            hdr: "hdr10",
            hdr_peak: 1000,
            quality: "high",
            encoder: "hevc_nvenc",
            bitrate_kbps: 0,
            stereo_mode: Some("sbs"),
            audio_path: Some(Path::new("audio.wav")),
            expected_frames: 600,
            part_path: Path::new("out.part.mp4"),
            hdr_meta: true,
            has_nvenc: true,
        });
        assert!(hdr_args.iter().any(|a| a == "smpte2084"));
        assert!(hdr_args.iter().any(|a| a == "bt2020nc"));
        assert!(hdr_args.iter().any(|a| a == "-mastering_display"));
        assert!(hdr_args.iter().any(|a| a == "stereo_mode=left_right"));
        assert!(hdr_args.iter().any(|a| a == "+faststart"));
    }

    #[test]
    fn embedded_http_server_serves_index_and_health() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let (listener, port) = bind_local_listener().await.unwrap();
            let state = create_state(port);
            let router = build_router(state);
            let srv = tokio::spawn(async move {
                let _ = axum::serve(listener, router).await;
            });

            // Raw TCP HTTP/1.1 request to verify trusted host check, index.html & /api/health
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            let req = format!(
                "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(req.as_bytes()).await.unwrap();
            let mut resp = String::new();
            stream.read_to_string(&mut resp).await.unwrap();
            assert!(resp.starts_with("HTTP/1.1 200 OK"));
            assert!(resp.contains("Seedreal Shader Studio"));

            let mut stream2 = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            let req2 = format!(
                "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
            );
            stream2.write_all(req2.as_bytes()).await.unwrap();
            let mut resp2 = String::new();
            stream2.read_to_string(&mut resp2).await.unwrap();
            assert!(resp2.starts_with("HTTP/1.1 200 OK"));
            assert!(resp2.contains("\"app\":\"seedreal-shader\""));
            assert!(resp2.contains("\"framestream\""));

            srv.abort();
        });
    }
}
