// Native FFmpeg discovery, parallel GPU/CPU encoder probing, SDR/HDR10/HLG argument builder, and ffprobe.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;

use serde::Serialize;

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
pub fn apply_no_window_std(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn apply_no_window_std(_cmd: &mut Command) {}

#[cfg(windows)]
pub fn apply_no_window_tokio(cmd: &mut tokio::process::Command) {
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn apply_no_window_tokio(_cmd: &mut tokio::process::Command) {}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Encoders {
    pub x264: bool,
    pub nvenc: bool,
    pub x265: bool,
    pub hevc_nvenc: bool,
    pub svtav1: bool,
    pub av1_nvenc: bool,
}

#[derive(Clone, Debug, Default)]
pub struct FfmpegCaps {
    pub ffmpeg_path: Option<PathBuf>,
    pub ffprobe_path: Option<PathBuf>,
    pub encoders: Encoders,
    pub hdr_meta: bool,
}

impl FfmpegCaps {
    pub fn has_ffmpeg(&self) -> bool {
        self.ffmpeg_path.is_some()
    }
}

fn find_ffmpeg() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_p) = std::env::var("FFMPEG_PATH") {
        if !env_p.trim().is_empty() {
            candidates.push(PathBuf::from(env_p));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("ffmpeg.exe"));
            candidates.push(dir.join("ffmpeg").join("bin").join("ffmpeg.exe"));
            candidates.push(dir.join(".runtime").join("ffmpeg").join("bin").join("ffmpeg.exe"));
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join("Seedreal").join(".runtime").join("ffmpeg").join("bin").join("ffmpeg.exe"));
                if let Some(grand) = parent.parent() {
                    candidates.push(grand.join("Seedreal").join(".runtime").join("ffmpeg").join("bin").join("ffmpeg.exe"));
                }
            }
        }
    }
    candidates.push(PathBuf::from("ffmpeg"));
    candidates.push(PathBuf::from(r"C:\ffmpeg\bin\ffmpeg.exe"));
    candidates.push(PathBuf::from(r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"));

    for c in candidates {
        let mut cmd = Command::new(&c);
        apply_no_window_std(&mut cmd);
        if let Ok(out) = cmd.args(["-hide_banner", "-version"]).output() {
            if out.status.success() {
                return Some(c);
            }
        }
    }
    None
}

fn derive_ffprobe(ffmpeg: &Path) -> Option<PathBuf> {
    let name = ffmpeg.file_name()?.to_string_lossy();
    let replaced = if name.to_ascii_lowercase().ends_with("ffmpeg.exe") {
        format!("{}ffprobe.exe", &name[..name.len() - "ffmpeg.exe".len()])
    } else if name.to_ascii_lowercase().ends_with("ffmpeg") {
        format!("{}ffprobe", &name[..name.len() - "ffmpeg".len()])
    } else {
        return None;
    };
    Some(match ffmpeg.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.join(replaced),
        _ => PathBuf::from(replaced),
    })
}

fn probe_encoder(ffmpeg: &Path, extra_args: &[&str]) -> bool {
    let mut cmd = Command::new(ffmpeg);
    apply_no_window_std(&mut cmd);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.1",
    ]);
    cmd.args(extra_args);
    cmd.args(["-f", "null", "-"]);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

/// Probes FFmpeg + hardware/software encoders in parallel (~250ms total).
pub fn probe_ffmpeg_caps() -> FfmpegCaps {
    let Some(ffmpeg) = find_ffmpeg() else {
        return FfmpegCaps::default();
    };
    let ffprobe = derive_ffprobe(&ffmpeg);

    let mut cmd = Command::new(&ffmpeg);
    apply_no_window_std(&mut cmd);
    let enc_list = cmd
        .args(["-hide_banner", "-encoders"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();

    let has_x264 = enc_list.contains("libx264");
    let has_nvenc = enc_list.contains("h264_nvenc");
    let has_x265 = enc_list.contains("libx265");
    let has_hevc_nvenc = enc_list.contains("hevc_nvenc");
    let has_svtav1 = enc_list.contains("libsvtav1");
    let has_av1_nvenc = enc_list.contains("av1_nvenc");

    let (nvenc, x265, hevc_nvenc, svtav1, av1_nvenc, hdr_meta) = thread::scope(|s| {
        let ff = &ffmpeg;
        let t_nvenc = s.spawn(move || has_nvenc && probe_encoder(ff, &["-c:v", "h264_nvenc"]));
        let t_x265 = s.spawn(move || {
            has_x265 && probe_encoder(ff, &["-c:v", "libx265", "-profile:v", "main10", "-pix_fmt", "yuv420p10le"])
        });
        let t_hevc_nvenc = s.spawn(move || {
            has_hevc_nvenc && probe_encoder(ff, &["-c:v", "hevc_nvenc", "-profile:v", "main10", "-pix_fmt", "p010le"])
        });
        let t_svtav1 = s.spawn(move || {
            has_svtav1 && probe_encoder(ff, &["-c:v", "libsvtav1", "-preset", "10", "-pix_fmt", "yuv420p10le"])
        });
        let t_av1_nvenc = s.spawn(move || {
            has_av1_nvenc && probe_encoder(ff, &["-c:v", "av1_nvenc", "-pix_fmt", "p010le"])
        });
        let t_meta = s.spawn(move || {
            let mut mcmd = Command::new(ff);
            apply_no_window_std(&mut mcmd);
            mcmd.args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-mastering_display",
                "G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)",
                "-content_light",
                "1000,400",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=64x64:d=0.05",
                "-frames:v",
                "1",
                "-f",
                "null",
                "-",
            ]);
            mcmd.output().map(|o| o.status.success()).unwrap_or(false)
        });
        (
            t_nvenc.join().unwrap_or(false),
            t_x265.join().unwrap_or(false),
            t_hevc_nvenc.join().unwrap_or(false),
            t_svtav1.join().unwrap_or(false),
            t_av1_nvenc.join().unwrap_or(false),
            t_meta.join().unwrap_or(false),
        )
    });

    FfmpegCaps {
        ffmpeg_path: Some(ffmpeg),
        ffprobe_path: ffprobe,
        encoders: Encoders {
            x264: has_x264,
            nvenc,
            x265,
            hevc_nvenc,
            svtav1,
            av1_nvenc,
        },
        hdr_meta,
    }
}

pub fn resolve_encoder(req_enc: &str, hdr: &str, hdr_codec: &str, enc: &Encoders) -> Option<&'static str> {
    let want_gpu = req_enc == "nvenc" || req_enc == "auto";
    if hdr == "sdr" {
        return if want_gpu && enc.nvenc {
            Some("nvenc")
        } else if enc.x264 {
            Some("x264")
        } else {
            None
        };
    }
    let prefer_av1 = hdr_codec == "av1";
    if prefer_av1 {
        if want_gpu && enc.av1_nvenc {
            return Some("av1_nvenc");
        }
        if req_enc != "nvenc" && enc.svtav1 {
            return Some("svtav1");
        }
        if enc.av1_nvenc {
            return Some("av1_nvenc");
        }
        if enc.svtav1 {
            return Some("svtav1");
        }
    }
    if want_gpu && enc.hevc_nvenc {
        return Some("hevc_nvenc");
    }
    if req_enc != "nvenc" && enc.x265 {
        return Some("x265");
    }
    if enc.hevc_nvenc {
        return Some("hevc_nvenc");
    }
    if enc.x265 {
        return Some("x265");
    }
    if enc.av1_nvenc {
        return Some("av1_nvenc");
    }
    if enc.svtav1 {
        return Some("svtav1");
    }
    None
}

pub struct EncodeParams<'a> {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub pixfmt: &'a str,
    pub hdr: &'a str,
    pub hdr_peak: u32,
    pub quality: &'a str,
    pub encoder: &'a str,
    pub bitrate_kbps: u32,
    pub stereo_mode: Option<&'a str>,
    pub audio_path: Option<&'a Path>,
    pub expected_frames: u64,
    pub part_path: &'a Path,
    pub hdr_meta: bool,
    pub has_nvenc: bool,
}

fn build_video_args(p: &EncodeParams<'_>) -> Vec<String> {
    let rate: Option<Vec<String>> = if p.bitrate_kbps > 0 {
        let b = p.bitrate_kbps;
        let maxrate = ((b as f64) * 1.5).round() as u32;
        Some(vec![
            "-b:v".into(),
            format!("{b}k"),
            "-maxrate".into(),
            format!("{maxrate}k"),
            "-bufsize".into(),
            format!("{}k", b * 2),
        ])
    } else {
        None
    };

    if p.hdr != "sdr" {
        let is_pq = p.hdr == "hdr10";
        let trc_code = if is_pq { 16 } else { 18 };
        let peak = p.hdr_peak.clamp(400, 4000);
        let md_str = format!(
            "G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L({},1)",
            peak as u64 * 10_000
        );
        let cll_str = format!("{peak},{}", ((peak as f64) * 0.4).round() as u32);

        return match p.encoder {
            "hevc_nvenc" => {
                let cq = match p.quality {
                    "low" => "24",
                    "medium" => "20",
                    "high" => "16",
                    _ => "18",
                };
                let mut v: Vec<String> = vec![
                    "-c:v".into(), "hevc_nvenc".into(),
                    "-profile:v".into(), "main10".into(),
                    "-tier".into(), "high".into(),
                    "-preset".into(), "p5".into(),
                    "-tune".into(), "hq".into(),
                    "-rc".into(), "vbr".into(),
                ];
                if let Some(rc) = rate {
                    v.extend(rc);
                } else {
                    v.extend([
                        "-cq".into(), cq.into(),
                        "-b:v".into(), "0".into(),
                        "-maxrate".into(), "100M".into(),
                        "-bufsize".into(), "200M".into(),
                    ]);
                }
                v.extend([
                    "-tag:v".into(), "hvc1".into(),
                    "-pix_fmt".into(), "p010le".into(),
                    "-bsf:v".into(),
                    format!("hevc_metadata=colour_primaries=9:transfer_characteristics={trc_code}:matrix_coefficients=9:video_full_range_flag=0"),
                ]);
                v
            }
            "x265" => {
                let crf = match p.quality {
                    "low" => "24",
                    "medium" => "20",
                    "high" => "16",
                    _ => "18",
                };
                let preset = if p.quality == "high" { "medium" } else { "fast" };
                let x265p = if is_pq {
                    format!("hdr10=1:hdr10-opt=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display={md_str}:max-cll={cll_str}")
                } else {
                    "repeat-headers=1:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:atc-sei=18".into()
                };
                let mut v: Vec<String> = vec![
                    "-c:v".into(), "libx265".into(),
                    "-profile:v".into(), "main10".into(),
                    "-preset".into(), preset.into(),
                ];
                if let Some(rc) = rate {
                    v.extend(rc);
                } else {
                    v.extend(["-crf".into(), crf.into()]);
                }
                v.extend([
                    "-tag:v".into(), "hvc1".into(),
                    "-pix_fmt".into(), "yuv420p10le".into(),
                    "-x265-params".into(), x265p,
                ]);
                v
            }
            "av1_nvenc" => {
                let cq = match p.quality {
                    "low" => "28",
                    "medium" => "24",
                    "high" => "19",
                    _ => "21",
                };
                let mut v: Vec<String> = vec![
                    "-c:v".into(), "av1_nvenc".into(),
                    "-preset".into(), "p5".into(),
                    "-tune".into(), "hq".into(),
                    "-rc".into(), "vbr".into(),
                ];
                if let Some(rc) = rate {
                    v.extend(rc);
                } else {
                    v.extend([
                        "-cq".into(), cq.into(),
                        "-b:v".into(), "0".into(),
                        "-maxrate".into(), "100M".into(),
                        "-bufsize".into(), "200M".into(),
                    ]);
                }
                v.extend([
                    "-pix_fmt".into(), "p010le".into(),
                    "-bsf:v".into(),
                    format!("av1_metadata=color_primaries=9:transfer_characteristics={trc_code}:matrix_coefficients=9:color_range=tv"),
                ]);
                v
            }
            _ => {
                // libsvtav1 10-bit CPU
                let crf = match p.quality {
                    "low" => "32",
                    "medium" => "26",
                    "high" => "20",
                    _ => "22",
                };
                let preset = if p.quality == "high" { "6" } else { "8" };
                let svtp = if is_pq {
                    format!("enable-hdr=1:color-primaries=9:transfer-characteristics=16:matrix-coefficients=9:color-range=0:mastering-display={md_str}:content-light={cll_str}")
                } else {
                    "color-primaries=9:transfer-characteristics=18:matrix-coefficients=9:color-range=0".into()
                };
                let mut v: Vec<String> = vec![
                    "-c:v".into(), "libsvtav1".into(),
                    "-preset".into(), preset.into(),
                ];
                if let Some(rc) = rate {
                    v.extend(rc);
                } else {
                    v.extend(["-crf".into(), crf.into()]);
                }
                v.extend([
                    "-pix_fmt".into(), "yuv420p10le".into(),
                    "-svtav1-params".into(), svtp,
                ]);
                v
            }
        };
    }

    let use_nvenc = p.encoder == "nvenc" && p.has_nvenc;
    if let Some(rc) = rate {
        if use_nvenc {
            let mut v: Vec<String> = vec![
                "-c:v".into(), "h264_nvenc".into(),
                "-preset".into(), "p5".into(),
                "-tune".into(), "hq".into(),
                "-rc".into(), "vbr".into(),
            ];
            v.extend(rc);
            v.extend(["-profile:v".into(), "high".into()]);
            return v;
        }
        let preset = if p.quality == "high" { "medium" } else { "fast" };
        let mut v: Vec<String> = vec!["-c:v".into(), "libx264".into(), "-preset".into(), preset.into()];
        v.extend(rc);
        v.extend(["-profile:v".into(), "high".into()]);
        return v;
    }

    let (crf, cq) = match p.quality {
        "low" => ("23", "25"),
        "medium" => ("19", "21"),
        "high" => ("16", "18"),
        _ => ("18", "20"),
    };
    if use_nvenc {
        vec![
            "-c:v".into(), "h264_nvenc".into(),
            "-preset".into(), "p5".into(),
            "-tune".into(), "hq".into(),
            "-rc".into(), "vbr".into(),
            "-cq".into(), cq.into(),
            "-b:v".into(), "0".into(),
            "-maxrate".into(), "60M".into(),
            "-bufsize".into(), "120M".into(),
            "-profile:v".into(), "high".into(),
        ]
    } else {
        let preset = if p.quality == "high" { "medium" } else { "fast" };
        vec![
            "-c:v".into(), "libx264".into(),
            "-preset".into(), preset.into(),
            "-crf".into(), crf.into(),
            "-profile:v".into(), "high".into(),
        ]
    }
}

pub fn build_ffmpeg_args(p: &EncodeParams<'_>) -> Vec<String> {
    let is_hdr = p.hdr != "sdr";
    let is_pq = p.hdr == "hdr10";
    let trc = if is_pq { "smpte2084" } else { "arib-std-b67" };
    let peak = p.hdr_peak.clamp(400, 4000);

    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-y".into(),
    ];

    if is_pq && p.hdr_meta {
        args.extend([
            "-mastering_display".into(),
            format!(
                "G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L({},1)",
                peak as u64 * 10_000
            ),
            "-content_light".into(),
            format!("{peak},{}", ((peak as f64) * 0.4).round() as u32),
        ]);
    }

    args.extend([
        "-f".into(), "rawvideo".into(),
        "-pix_fmt".into(), p.pixfmt.into(),
        "-s".into(), format!("{}x{}", p.width, p.height),
        "-r".into(), p.fps.to_string(),
    ]);

    if is_hdr {
        args.extend([
            "-color_range".into(), "tv".into(),
            "-colorspace".into(), "bt2020nc".into(),
            "-color_primaries".into(), "bt2020".into(),
            "-color_trc".into(), trc.into(),
        ]);
    } else if p.pixfmt == "yuv420p" {
        args.extend([
            "-color_range".into(), "tv".into(),
            "-colorspace".into(), "bt709".into(),
        ]);
    }
    args.extend(["-i".into(), "pipe:0".into()]);

    if let Some(audio) = p.audio_path {
        args.extend(["-i".into(), audio.to_string_lossy().into_owned()]);
    }

    if is_hdr {
        let need_planar = p.encoder == "x265" || p.encoder == "svtav1";
        let sp = format!("setparams=color_primaries=bt2020:color_trc={trc}:colorspace=bt2020nc:range=tv");
        let vf = if need_planar {
            format!("format=yuv420p10le,{sp}")
        } else {
            sp
        };
        args.extend(["-vf".into(), vf]);
    } else if p.pixfmt == "rgba" {
        args.extend([
            "-vf".into(),
            "vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p".into(),
        ]);
    }

    args.extend(build_video_args(p));

    if is_hdr {
        args.extend([
            "-colorspace".into(), "bt2020nc".into(),
            "-color_primaries".into(), "bt2020".into(),
            "-color_trc".into(), trc.into(),
            "-color_range".into(), "tv".into(),
            "-r".into(), p.fps.to_string(),
        ]);
    } else {
        args.extend([
            "-colorspace".into(), "bt709".into(),
            "-color_primaries".into(), "bt709".into(),
            "-color_trc".into(), "bt709".into(),
            "-color_range".into(), "tv".into(),
            "-pix_fmt".into(), "yuv420p".into(),
            "-r".into(), p.fps.to_string(),
        ]);
    }

    match p.stereo_mode {
        Some("sbs") => args.extend(["-metadata:s:v:0".into(), "stereo_mode=left_right".into()]),
        Some("tb") => args.extend(["-metadata:s:v:0".into(), "stereo_mode=top_bottom".into()]),
        _ => {}
    }

    if p.audio_path.is_some() {
        args.extend([
            "-af".into(), "apad".into(),
            "-c:a".into(), "aac".into(),
            "-b:a".into(), "320k".into(),
            "-ar".into(), "48000".into(),
            "-ac".into(), "2".into(),
            "-shortest".into(),
        ]);
    }

    args.extend([
        "-frames:v".into(),
        p.expected_frames.to_string(),
        "-movflags".into(),
        "+faststart".into(),
        p.part_path.to_string_lossy().into_owned(),
    ]);

    args
}

pub fn probe_output_json(ffprobe: Option<&Path>, file: &Path) -> Option<serde_json::Value> {
    let ffprobe = ffprobe?;
    let mut cmd = Command::new(ffprobe);
    apply_no_window_std(&mut cmd);
    let out = cmd
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name,codec_type,profile,pix_fmt,color_transfer,color_primaries,color_space,width,height,r_frame_rate,sample_rate,channels,duration,nb_frames:format=duration,size",
            "-of",
            "json",
        ])
        .arg(file)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    serde_json::from_slice(&out.stdout).ok()
}
