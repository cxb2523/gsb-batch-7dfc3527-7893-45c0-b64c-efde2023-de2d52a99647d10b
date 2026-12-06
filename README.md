# Seedreal Shader Studio (Windows Desktop Edition)

Standalone Windows desktop application for **Seedreal Shader Studio**, built with **Tauri 2 + Rust (Axum/Tokio)**, an embedded WebGL2/WebGPU frontend (including **live HDR preview**), and direct **FFmpeg GPU export**.

Everything runs 100% locally on your machine: no browser tab, no Node.js, no account, no cloud.

## Features

- **12 procedural GLSL shader families × 4 demoscene detail tiers (`1K` / `4K` / `16K` / `64K`)**: Apollonian, Mandelbox/KIFS, Gyroid, Plasma, Kaleido, Menger, Warp, Mandelbulb, Cyber Lattice, Singularity, Neon Megacity, and Crystal Cavern — with a live GLSL editor, 9-thumbnail random gallery, multi-scene transitions, and seamless loops.
- **True Live HDR Preview**: 60 FPS preview via WebGPU (`rgba16float` + extended tone mapping) on Windows HDR displays, plus a real-time nits heatmap. *(Enable under Export → HDR → HDR10 / HLG.)*
- **Procedural Music & Custom Audio**: 8 built-in electronic genres (Psytrance, Acid Techno, Synthwave, DnB, Cyberpunk, Deep House, Glitch/IDM, Ambient) synthesized via Web Audio `OfflineAudioContext`, or drag-and-drop your own songs (`MP3`, `WAV`, `FLAC`, `OGG`, `M4A`) with 120 Hz beat synchronization.
- **Fast Video, Audio & Image Export**:
  - **MP4 SDR (8-bit H.264)** and **HDR10 (PQ) / HLG (10-bit HEVC & AV1)** using NVIDIA NVENC or CPU (`x264` / `x265` / `SVT-AV1`)
  - **Stereo 3D** (Full/Half Side-by-Side & Top-Bottom, plus red-cyan anaglyph preview)
  - **16-bit HDR PNG** (`cICP` / `mDCv` / `cLLi`), SDR PNG, **24-bit WAV**, and compact **standalone HTML demos**
- **Bilingual UI**: Switch between English and German (`EN / DE`) directly in the top bar.

## Download (Releases)

Two download options are provided under **[Releases](https://github.com/Nikiomedia/seedreal-tauri/releases)**:

1. **`SeedrealShaderStudio-v1.1.0-win64-with-ffmpeg.zip`** *(Recommended)* — All-in-one portable bundle including static `ffmpeg.exe` & `ffprobe.exe`. Extract everything into one folder and launch `SeedrealShaderStudio.exe`.
2. **`SeedrealShaderStudio.exe`** — Single standalone executable (~10.5 MB) for systems that already have FFmpeg installed (e.g. `winget install Gyan.FFmpeg`) or when MP4 video export is not needed.

### Where Files Are Saved
- **MP4 exports**: `exports\` folder right next to `SeedrealShaderStudio.exe` (or `Videos\Seedreal Shader Studio\` if the app directory is read-only)
- **PNG / WAV / HTML / JSON downloads**: Standard Windows "Save As" dialog
- **Settings & favorites**: `%LOCALAPPDATA%\SeedrealShaderStudio\WebView2\`

## Build from Source

Requirements: Windows 10/11 (Edge WebView2 runtime preinstalled), Rust toolchain + MSVC Build Tools.

```powershell
cargo test --release
cargo build --release
```

The release binary is created at `target\release\SeedrealShaderStudio.exe`.  
If the web repository exists as a sibling folder (`..\Seedreal`), `build.rs` automatically syncs frontend changes into `frontend/` on every build.

---

*German quickstart guide: [LIESMICH.txt](LIESMICH.txt)*
