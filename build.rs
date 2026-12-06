// Build script for Seedreal Shader Studio (Tauri 2)
// 1. Generates crisp multi-resolution Apollonian icon.ico + icon.png
// 2. Auto-syncs frontend files from ../Seedreal when present (single source of truth!)
// 3. Runs tauri_build::build() to embed Windows resources & Tauri context.

use std::fs;
use std::path::Path;

fn main() {
    generate_icons();
    sync_frontend_from_sibling();

    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=capabilities/default.json");
    println!("cargo:rerun-if-changed=frontend");
    println!("cargo:rerun-if-changed=../Seedreal/index.html");
    println!("cargo:rerun-if-changed=../Seedreal/style.css");
    println!("cargo:rerun-if-changed=../Seedreal/assets");
    println!("cargo:rerun-if-changed=../Seedreal/src");

    tauri_build::build();
}

fn sync_frontend_from_sibling() {
    let sibling = Path::new("../Seedreal");
    if !sibling.join("index.html").is_file() {
        return;
    }
    let dst = Path::new("frontend");
    let _ = fs::create_dir_all(dst);
    copy_if_changed(&sibling.join("index.html"), &dst.join("index.html"));
    copy_if_changed(&sibling.join("style.css"), &dst.join("style.css"));
    sync_dir(&sibling.join("assets"), &dst.join("assets"));
    sync_dir(&sibling.join("src"), &dst.join("src"));
}

fn sync_dir(src: &Path, dst: &Path) {
    let Ok(entries) = fs::read_dir(src) else {
        return;
    };
    let _ = fs::create_dir_all(dst);
    for entry in entries.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            sync_dir(&p, &target);
        } else if p.is_file() {
            copy_if_changed(&p, &target);
        }
    }
}

fn copy_if_changed(src: &Path, dst: &Path) {
    let Ok(new_bytes) = fs::read(src) else {
        return;
    };
    if let Ok(old_bytes) = fs::read(dst) {
        if old_bytes == new_bytes {
            return;
        }
    }
    if let Some(parent) = dst.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(dst, new_bytes);
}

fn generate_icons() {
    let icons_dir = Path::new("icons");
    let _ = fs::create_dir_all(icons_dir);

    let png_path = icons_dir.join("icon.png");
    let ico_path = icons_dir.join("icon.ico");
    if png_path.is_file() && ico_path.is_file() {
        return;
    }

    let rgba256 = render_logo_rgba(256);
    let png256 = encode_png_rgba(&rgba256, 256);
    let _ = fs::write(&png_path, &png256);

    let sizes: [u32; 4] = [16, 32, 48, 256];
    let mut pngs: Vec<(u32, Vec<u8>)> = Vec::with_capacity(sizes.len());
    for &sz in &sizes {
        let data = if sz == 256 {
            png256.clone()
        } else {
            encode_png_rgba(&render_logo_rgba(sz), sz)
        };
        pngs.push((sz, data));
    }

    // Build standard multi-size PNG-in-ICO file
    let count = pngs.len() as u16;
    let mut ico: Vec<u8> = Vec::new();
    ico.extend_from_slice(&0u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&count.to_le_bytes());

    let mut offset = 6u32 + (pngs.len() as u32) * 16;
    for (sz, data) in &pngs {
        let dim = if *sz >= 256 { 0u8 } else { *sz as u8 };
        ico.push(dim);
        ico.push(dim);
        ico.push(0);
        ico.push(0);
        ico.extend_from_slice(&1u16.to_le_bytes());
        ico.extend_from_slice(&32u16.to_le_bytes());
        ico.extend_from_slice(&(data.len() as u32).to_le_bytes());
        ico.extend_from_slice(&offset.to_le_bytes());
        offset += data.len() as u32;
    }
    for (_, data) in &pngs {
        ico.extend_from_slice(data);
    }
    let _ = fs::write(&ico_path, ico);
}

fn encode_png_rgba(rgba: &[u8], sz: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut buf, sz, sz);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().expect("png header");
        writer.write_image_data(rgba).expect("png data");
    }
    buf
}

fn render_logo_rgba(sz: u32) -> Vec<u8> {
    let w = sz as usize;
    let mut out = vec![0u8; w * w * 4];
    let aa = 4;
    let inv_aa = 1.0 / aa as f32;
    let px_unit = 32.0 / sz as f32;

    fn blend(dst: &mut [f32; 4], src: [f32; 4]) {
        let a = src[3].clamp(0.0, 1.0);
        let out_a = a + dst[3] * (1.0 - a);
        if out_a > 1e-5 {
            for c in 0..3 {
                dst[c] = (src[c] * a + dst[c] * dst[3] * (1.0 - a)) / out_a;
            }
            dst[3] = out_a;
        }
    }

    fn sd_round_rect(px: f32, py: f32, cx: f32, cy: f32, hw: f32, hh: f32, r: f32) -> f32 {
        let qx = (px - cx).abs() - hw + r;
        let qy = (py - cy).abs() - hh + r;
        qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r
    }

    for py_i in 0..w {
        for px_i in 0..w {
            let mut acc = [0.0f32; 4];
            for sy in 0..aa {
                for sx in 0..aa {
                    let x = (px_i as f32 + (sx as f32 + 0.5) * inv_aa) * px_unit;
                    let y = (py_i as f32 + (sy as f32 + 0.5) * inv_aa) * px_unit;
                    let mut col = [0.0f32; 4];
                    let d_rect = sd_round_rect(x, y, 16.0, 16.0, 14.0, 14.0, 6.0);
                    if d_rect <= 0.0 {
                        blend(&mut col, [24.0 / 255.0, 22.0 / 255.0, 20.0 / 255.0, 1.0]);
                    }
                    if d_rect.abs() <= 0.85 {
                        blend(&mut col, [71.0 / 255.0, 65.0 / 255.0, 57.0 / 255.0, 1.0]);
                    }
                    if ((x - 16.0).hypot(y - 16.0) - 8.5).abs() <= 0.9 {
                        blend(&mut col, [240.0 / 255.0, 236.0 / 255.0, 228.0 / 255.0, 1.0]);
                    }
                    if ((x - 13.5).hypot(y - 14.0) - 3.4).abs() <= 0.9 {
                        blend(&mut col, [232.0 / 255.0, 90.0 / 255.0, 36.0 / 255.0, 1.0]);
                    }
                    if ((x - 19.3).hypot(y - 17.8) - 2.5).abs() <= 0.8 {
                        blend(&mut col, [214.0 / 255.0, 162.0 / 255.0, 74.0 / 255.0, 1.0]);
                    }
                    if (x - 18.3).hypot(y - 11.7) - 1.45 <= 0.0 {
                        blend(&mut col, [232.0 / 255.0, 90.0 / 255.0, 36.0 / 255.0, 1.0]);
                    }
                    for c in 0..4 {
                        acc[c] += col[c];
                    }
                }
            }
            let norm = 1.0 / (aa * aa) as f32;
            let idx = (py_i * w + px_i) * 4;
            for c in 0..4 {
                out[idx + c] = (acc[c] * norm * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    out
}
