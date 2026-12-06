// Seedreal Shader Studio — Lightweight DE / EN Internationalization

import { FAMILIES, DETAIL_TIERS, PALETTES, MUSIC_GENRES, SCALES, ASPECTS, STEREO_MODES, HDR_MODES, HDR_CODECS } from "./recipe.js";

const STORAGE_KEY = "seedreal.lang.v1";

function detectInitialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "de" || saved === "en") return saved;
  } catch {}
  return "de";
}

let currentLang = detectInitialLang();

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  if (lang !== "de" && lang !== "en") return currentLang;
  currentLang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {}
  return currentLang;
}

// ------------------------------------------------------------------ UI String Dictionary
export const STRINGS = {
  de: {
    // Topbar
    "app.loading": "Lädt…",
    "top.open": "Öffnen",
    "top.open.title": "Projektdatei (JSON) öffnen",
    "top.save": "Speichern",
    "top.save.title": "Projekt als JSON speichern",
    "top.html.title": "Als eigenständige WebGL-HTML-Datei exportieren",
    "top.export": "MP4 Export",
    "top.export.title": "MP4 Video mit Musik exportieren",
    "top.lang.aria": "Sprache wählen",

    // Left generator panel
    "panel.generator": "Generator",
    "panel.inspector": "Einstellungen",
    "gen.seed": "Seed & Zufall",
    "gen.randomSeed.title": "Zufälliger Seed",
    "gen.applySeed.title": "Seed anwenden",
    "gen.newClip": "Neuer Zufalls-Clip",
    "gen.newShader": "Neuer Shader",
    "gen.newShader.title": "Neuer GLSL-Shader, Musik bleibt gleich",
    "gen.mutate": "Mutieren",
    "gen.mutate.title": "Aktuellen Shader leicht mutieren",
    "gen.newMusic": "Neue Musik",
    "gen.newMusic.title": "Neue prozedurale Musik generieren",
    "gen.uploadSong": "Song laden",
    "gen.uploadSong.title": "Eigenen Song (MP3/WAV/OGG/FLAC) hochladen",
    "gen.prev": "Zurück",
    "gen.prev.title": "Vorheriger Clip",
    "gen.next": "Vor",
    "gen.next.title": "Nächster Clip",
    "gen.tier": "Demoscene-Klasse",
    "gen.tierHint": "Mehr Layer, Licht, Partikel & vollerer Sound pro Klasse.",
    "gen.keep": "Beim Würfeln behalten",
    "lock.family": "Stil",
    "lock.colors": "Farben",
    "lock.music": "Musik",
    "lock.reactivity": "Reaktion",
    "gen.family": "Shader-Familie",
    "gen.allFamilies": "Alle {count} Familien (Völliger Zufall)",
    "gen.gallery": "Zufalls-Galerie",
    "gen.galleryRefresh": "Neu",
    "gen.galleryRefresh.title": "9 neue zufällige Shader sofort rendern",
    "gen.favorites": "Favoriten",
    "gen.favSave": "Merken",
    "gen.favSave.title": "Aktuellen Clip speichern",
    "gen.favEmpty": "Noch keine Favoriten.",
    "gen.favRemove": "Entfernen",

    // Stage, HUD & transport
    "hud.meters.title": "Live Audio-Reaktion (Bass / Mid / High / Beat)",
    "hud.ready": "BEREIT",
    "hud.computing": "Berechne…",
    "transport.start.title": "Zum Anfang (Pos1)",
    "transport.play.title": "Abspielen / Pause (Leertaste)",
    "transport.repeat.title": "Endlosschleife (R)",
    "transport.png.title": "Standbild als PNG speichern",
    "transport.wav.title": "Musik als WAV speichern",
    "transport.full.title": "Vollbild (F)",
    "transport.ready": "Bereit",
    "timeline.aria": "Zeitleiste",
    "common.beats": "Beats",
    "common.silent": "Stumm",
    "common.ownSong": "Eigener Song",
    "common.ownMusic": "Eigene Musik",
    "common.audio": "Audio…",

    // Inspector tabs
    "tab.shader": "Shader",
    "tab.react": "Reaktion",
    "tab.music": "Musik",
    "tab.code": "GLSL",
    "tab.export": "Export",

    // Shader tab
    "shader.g1": "Fraktal, Klasse & Geometrie",
    "shader.tier": "Demoscene-Detailklasse",
    "shader.family": "Shader-Familie",
    "shader.scenes": "Szenen pro Clip (Auto-Wechsel)",
    "shader.transition": "Übergang",
    "shader.trans.crossfade": "Weichblenden",
    "shader.trans.cut": "Harter Cut",
    "shader.speed": "Geschwindigkeit",
    "shader.zoom": "Zoom / Kamera-Brennweite",
    "shader.g2": "Farbpalette (Cosinus-Spektrum)",
    "shader.hue": "Farbton-Verschiebung",
    "shader.saturation": "Sättigung",
    "shader.exposure": "Belichtung",
    "shader.g3": "Post-Effekte (GPU 60 FPS)",
    "shader.bloom": "Glow / Bloom",
    "shader.aberration": "Chromatic Aberration",
    "shader.vignette": "Vignette",
    "shader.grain": "Filmkorn",

    // Reaction tab
    "react.g1": "Audio- & Beat-Reaktion",
    "react.intro": "Steuert direkt, wie stark der generierte GLSL-Code auf Bass, Mitten, Höhen und erkannte Beats reagiert, exakt synchron in Vorschau und MP4-Export.",
    "react.overall": "Gesamt-Reaktivität",
    "react.beatSurge": "Beat-Schub (Zeit-Warp auf Kick)",
    "react.bassMorph": "Bass-Morph (Fraktal-Form)",
    "react.colorPulse": "Farb-Impuls auf Beat",
    "react.beatFlash": "Licht- & Glow-Flash auf Hit",
    "react.gFx": "Demoscene-Layer & Beat-FX",
    "react.particles": "3D-Partikel & Funken (ab 4K)",
    "react.shockwave": "3D-Schockwelle & Scan (ab 4K)",
    "react.offIn1k": "in 1K aus",
    "react.beatZoom": "Beat-Zoom (Kamera-Punch)",
    "react.kaleido": "Kaleidoskop-Spiegel FX",
    "react.off": "Aus",
    "react.g2": "Beat-Erkennung",
    "react.sensitivity": "Beat-Empfindlichkeit",
    "react.detectedBpm": "Erkannte BPM",
    "react.detectedBeats": "Erkannte Beats",
    "react.hits": "{n} Hits",
    "react.analysisRate": "Analyse-Rate",
    "react.analysisVal": "120 Hz (frame-genau)",

    // Music tab
    "music.gSrc": "Audio-Quelle",
    "music.mode": "Modus",
    "music.mode.synth": "Generierte Musik",
    "music.mode.file": "Eigene Musik",
    "music.mode.silent": "Stumm",
    "music.gFile": "Eigene Musik hochladen (Beat-Sync)",
    "music.loaded": "Audio geladen",
    "music.bpmDetected": "{bpm} BPM erkannt",
    "music.dropPrompt": "MP3, WAV, OGG, FLAC oder M4A hierher ziehen oder auswählen.",
    "music.pick": "Musik auswählen",
    "music.fullLen": "Volle Songlänge ({time})",
    "music.lenSet": "Clip-Länge auf {time} gesetzt.",
    "music.offset": "Startpunkt im Song",
    "music.duration": "Clip-Dauer",
    "music.volume": "Lautstärke",
    "music.gGen": "Prozeduraler Synthesizer",
    "music.genre": "Musik-Genre",
    "music.bpm": "Tempo (BPM)",
    "music.key": "Grundton",
    "music.scale": "Tonleiter",
    "music.energy": "Energie / Intensität",
    "music.bars": "{sec} s ({bars} Takte)",
    "music.loop": "Nahtloser Loop (Takt- & Bild-Sync)",
    "music.roll": "Neue Melodie & Beats",
    "music.mixer": "Mixer",
    "music.gSilent": "Stumm-Modus",
    "music.virtualBpm": "Virtueller Takt (BPM)",

    // GLSL tab
    "code.g1": "Live GLSL Fragment Shader ({bytes} Bytes Kern-Code)",
    "code.hint": "Jeder Seed generiert echten WebGL2-GLSL-Code. Du kannst ihn direkt bearbeiten (Strg+Enter zum Anwenden) oder als kompakte Demo-HTML-Datei exportieren.",
    "code.apply": "Anwenden (Live)",
    "code.readable": "Lesbare Ansicht",
    "code.minified": "{tier} Minified",
    "code.copy": "Kopieren",
    "code.reset": "Zurücksetzen",
    "code.errPrefix": "Fehler:\n{err}",
    "code.compiled": "✓ Kompiliert in {ms} ms · {name} · Uniforms: uTime, uRes, uBass, uMid, uHigh, uBeat, uBeatPhase",
    "code.compiledLive": "✓ Live kompiliert in {ms} ms",
    "code.toastApplied": "GLSL-Shader live übernommen.",
    "code.toastCopied": "GLSL-Code in die Zwischenablage kopiert.",
    "code.toastCopyErr": "Kopieren fehlgeschlagen.",
    "code.toastReset": "Original-Shader wiederhergestellt.",
    "code.gHtml": "Eigenständiges {tier}-WebGL-Demo",
    "code.saveHtml": "Als kompakte {tier}-HTML-Datei speichern",

    // Export tab
    "export.g1": "Video-Format",
    "export.aspect": "Seitenverhältnis",
    "export.resolution": "Auflösung (kurze Kante)",
    "export.fps": "Bildrate (FPS)",
    "export.quality": "Qualität",
    "export.q.low": "Schnell",
    "export.q.medium": "Mittel",
    "export.q.high": "Hoch",
    "export.encoder": "Encoder",
    "export.enc.auto": "Auto (GPU)",
    "export.enc.nvenc": "NVENC GPU",
    "export.enc.cpu": "CPU",
    "export.output": "Ausgabe: {w} × {h} px{tag} · {fps} fps · {frames} Frames",
    "export.gHdr": "HDR (10-Bit Rec.2020)",
    "export.hdrMode": "Dynamikumfang",
    "export.hdr.sdr": "SDR 8-Bit",
    "export.hdr.hdr10": "HDR10 (PQ)",
    "export.hdr.hlg": "HLG",
    "export.hdrCodec": "HDR-Codec (10-Bit)",
    "export.hdrPeak": "Spitzenhelligkeit (Peak)",
    "export.hdrBoost": "HDR-Leuchtkraft (Highlights)",
    "export.hdrPreview": "Vorschau im Studio",
    "export.hdrPrev.sdr": "Normal (SDR)",
    "export.hdrPrev.hdr": "Live HDR",
    "export.hdrPrev.heatmap": "Heatmap",
    "export.hdrDisplayYes": "✓ HDR-Display erkannt – Live HDR gibt echte Helligkeit (>203 Nits) direkt an deinen TV/Monitor aus. Tipp: Klicke oben links auf das HDR-Badge zum schnellen Umschalten.",
    "export.hdrDisplayNo": "SDR-Display erkannt (Windows HDR scheint aus zu sein) – Live HDR funktioniert am besten auf einem aktiven HDR-Monitor/TV.",
    "export.hdrLiveUnsupported": "Hinweis: Live-HDR-Canvas (WebGPU) ist in diesem Browser nicht verfügbar – Vorschau bleibt SDR, der Export ist trotzdem echtes 10-Bit HDR.",
    "export.displayLabel": "Display",
    "export.displayHdrReady": "HDR erkannt (Live HDR bereit)",
    "export.displayHdrOnly": "HDR erkannt (Browser ohne WebGPU)",
    "export.displaySdr": "SDR-Monitor",
    "hud.hdrToggleTitle": "Klicken: zwischen Live HDR und normaler SDR-Vorschau umschalten",
    "export.hdrNoteOff": "Standard 8-Bit SDR (Rec.709 / H.264) – maximale Kompatibilität auf jedem Gerät.",
    "export.hdrNoteHdr10": "Echtes 10-Bit HDR10 (Rec.2020 · ST 2084 PQ · bis {peak} Nits) + HDR-Metadaten. Ideal für OLED/HDR-Monitore, TVs, YouTube HDR & VLC. PNG-Snapshots werden automatisch als 16-Bit HDR-PNG gespeichert.",
    "export.hdrNoteHlg": "Echtes 10-Bit HLG (Rec.2020 · ARIB STD-B67). Passt sich flexibel an HDR- und SDR-Displays an. PNG-Snapshots werden als 16-Bit HDR-PNG gespeichert.",
    "export.hdrHeatmapLegend": "Heatmap: Grau = SDR (≤203 Nits) · Cyan/Grün = 203–450 · Gold/Orange = 450–800 · Magenta/Weiß = 800+ Nits.",
    "export.hdrNoFloat": "Hinweis: Diese GPU unterstützt keine 16-Bit-Float-Renderziele; HDR-Dynamikumfang ist eingeschränkt.",
    "export.hdrNoEncoder": "Warnung: Kein 10-Bit HDR-Encoder für diesen Codec gefunden.",
    "export.hdrServerOld": "Hinweis: Der lokale Server läuft noch in einer älteren Version (ohne HDR). Bitte einmal Start.bat (oder Stop.bat → Start.bat) ausführen und diese Seite neu laden.",
    "export.gStereo": "Stereo 3D (VR / 3D-TV / Beamer)",
    "export.stereo": "Stereo 3D",
    "export.stereoDepth": "3D-Tiefe (Augenabstand)",
    "export.stereoPreview": "Vorschau im Studio",
    "export.prev.2d": "2D normal",
    "export.prev.layout": "SBS / TAB",
    "export.prev.anaglyph": "Rot-Cyan 3D",
    "export.order.sbs": "Linkes Auge links",
    "export.order.tb": "Linkes Auge oben",
    "export.stereoFallback": " (4096-px-Limit: automatisch auf Half-Layout angepasst)",
    "export.stereoNoteOn": "Export: {w} × {h} px · {tag} · {order}. MP4 & PNG enthalten beide Augen + Stereo-Metadaten.{fb}",
    "export.stereoNoteOff": "Normales 2D-Bild. Wähle ein 3D-Layout für VR-Brillen (Quest / Vision / Pico), 3D-TVs oder YouTube 3D.",
    "export.g2": "Aktionen & Systemstatus",
    "export.localServer": "Lokaler Server",
    "export.active": "aktiv",
    "export.unreachable": "nicht erreichbar",
    "export.ffmpegReadyBoth": "bereit (NVENC + x264)",
    "export.ffmpegReadyCpu": "bereit (x264)",
    "export.ffmpegMissing": "fehlt",

    // Export modal
    "modal.title": "MP4 Video exportieren",
    "modal.loopTag": " · Nahtloser Loop",
    "modal.ready": "Bereit. Dank leichtgewichtiger GPU-Shader dauert der Export meist nur wenige Sekunden.",
    "modal.noServer": "Lokaler Server oder FFmpeg nicht erreichbar. Bitte App über Start.bat starten.",
    "modal.close": "Schließen",
    "modal.cancel": "Abbrechen",
    "modal.start": "Export starten",
    "modal.download": "MP4 herunterladen",
    "modal.finishing": "Finalisiere MP4 (Audio muxen & faststart)…",
    "modal.progress": "Frame {frame} / {total} · {fps} fps Render-Speed · ca. {eta} s übrig",
    "modal.resFile": "Datei",
    "modal.resVideo": "Video",
    "modal.resAudio": "Audio",
    "modal.noAudio": "kein Ton",
    "modal.resSize": "Größe",
    "modal.resTime": "Exportzeit",
    "modal.savedIn": "Gespeichert im Ordner <code>exports</code>.",
    "modal.done": "Fertig!",
    "modal.aborted": "Export abgebrochen.",
    "modal.failed": "Export fehlgeschlagen: {msg}",

    // Dropzone & toasts
    "drop.hint": "Audio-Datei (MP3/WAV/OGG/FLAC) oder Projekt-JSON hier ablegen",
    "toast.favSaved": "In Favoriten gespeichert.",
    "toast.thumbErr": "Thumbnail konnte nicht gerendert werden: {msg}",
    "toast.png3d": "3D-PNG ({tag}) gespeichert.",
    "toast.pngHdr": "16-Bit HDR-PNG ({tag}) gespeichert.",
    "toast.png": "PNG-Standbild gespeichert.",
    "toast.noWav": "Kein Audio vorhanden (Stumm-Modus).",
    "toast.htmlExported": "Eigenständiges HTML exportiert ({kb} KB).",
    "toast.projLoaded": "Projekt geladen.",
    "toast.projErr": "Projekt konnte nicht geladen werden: {msg}",
    "toast.audioTooBig": "Audio-Datei ist größer als 250 MB.",
    "toast.audioDecoding": "Dekodiere Audio & erkenne Beats…",
    "toast.audioLoaded": "„{name}“ geladen. Shader reagiert jetzt auf Bass, Mitten, Höhen & Beats.",
    "toast.audioErr": "Audio konnte nicht dekodiert werden: {msg}",

    // Studio & renderer internals
    "studio.synth": "Synthetisiere Musik…",
    "studio.analyze": "Analysiere Beats & Spektrum…",
    "studio.audioErr": "Audio-Fehler: {msg}",
    "studio.wsOpenErr": "Frame-Stream konnte nicht geöffnet werden",
    "studio.wsConnErr": "Frame-Stream Verbindungsfehler",
    "studio.wsLost": "Verbindung zum lokalen Export-Dienst verloren.",
    "studio.wsClosed": "Lokaler Export-Dienst hat den Stream geschlossen.",
    "studio.wsTimeout": "Timeout beim Senden von Videoframes.",
    "studio.aborted": "Abgebrochen",
    "studio.frameUploadErr": "Frame-Upload fehlgeschlagen",
    "studio.frameMismatch": "Nur {got} von {total} Frames angekommen.",
    "err.webgl2": "WebGL 2 ist nicht verfügbar. Bitte Chrome oder Edge mit Hardwarebeschleunigung nutzen.",
  },

  en: {
    // Topbar
    "app.loading": "Loading…",
    "top.open": "Open",
    "top.open.title": "Open project file (JSON)",
    "top.save": "Save",
    "top.save.title": "Save project as JSON",
    "top.html.title": "Export as standalone WebGL HTML file",
    "top.export": "MP4 Export",
    "top.export.title": "Export MP4 video with music",
    "top.lang.aria": "Select language",

    // Left generator panel
    "panel.generator": "Generator",
    "panel.inspector": "Inspector",
    "gen.seed": "Seed & Random",
    "gen.randomSeed.title": "Random seed",
    "gen.applySeed.title": "Apply seed",
    "gen.newClip": "New Random Clip",
    "gen.newShader": "New Shader",
    "gen.newShader.title": "New GLSL shader, keep current music",
    "gen.mutate": "Mutate",
    "gen.mutate.title": "Subtly mutate current shader",
    "gen.newMusic": "New Music",
    "gen.newMusic.title": "Generate new procedural music",
    "gen.uploadSong": "Load Song",
    "gen.uploadSong.title": "Upload your own song (MP3/WAV/OGG/FLAC)",
    "gen.prev": "Back",
    "gen.prev.title": "Previous clip",
    "gen.next": "Next",
    "gen.next.title": "Next clip",
    "gen.tier": "Demoscene Tier",
    "gen.tierHint": "More layers, lighting, particles & fuller sound per tier.",
    "gen.keep": "Keep When Rolling",
    "lock.family": "Style",
    "lock.colors": "Colors",
    "lock.music": "Music",
    "lock.reactivity": "Reaction",
    "gen.family": "Shader Family",
    "gen.allFamilies": "All {count} Families (Full Random)",
    "gen.gallery": "Random Gallery",
    "gen.galleryRefresh": "New",
    "gen.galleryRefresh.title": "Render 9 new random shaders instantly",
    "gen.favorites": "Favorites",
    "gen.favSave": "Save",
    "gen.favSave.title": "Save current clip",
    "gen.favEmpty": "No favorites yet.",
    "gen.favRemove": "Remove",

    // Stage, HUD & transport
    "hud.meters.title": "Live audio reaction (Bass / Mid / High / Beat)",
    "hud.ready": "READY",
    "hud.computing": "Computing…",
    "transport.start.title": "Jump to start (Home)",
    "transport.play.title": "Play / Pause (Space)",
    "transport.repeat.title": "Loop playback (R)",
    "transport.png.title": "Save still frame as PNG",
    "transport.wav.title": "Save music as WAV",
    "transport.full.title": "Fullscreen (F)",
    "transport.ready": "Ready",
    "timeline.aria": "Timeline",
    "common.beats": "Beats",
    "common.silent": "Silent",
    "common.ownSong": "Custom Song",
    "common.ownMusic": "Custom Music",
    "common.audio": "Audio…",

    // Inspector tabs
    "tab.shader": "Shader",
    "tab.react": "React",
    "tab.music": "Music",
    "tab.code": "GLSL",
    "tab.export": "Export",

    // Shader tab
    "shader.g1": "Fractal, Tier & Geometry",
    "shader.tier": "Demoscene Detail Tier",
    "shader.family": "Shader Family",
    "shader.scenes": "Scenes per Clip (Auto-Switch)",
    "shader.transition": "Transition",
    "shader.trans.crossfade": "Crossfade",
    "shader.trans.cut": "Hard Cut",
    "shader.speed": "Speed",
    "shader.zoom": "Zoom / Focal Length",
    "shader.g2": "Color Palette (Cosine Spectrum)",
    "shader.hue": "Hue Shift",
    "shader.saturation": "Saturation",
    "shader.exposure": "Exposure",
    "shader.g3": "Post Effects (GPU 60 FPS)",
    "shader.bloom": "Glow / Bloom",
    "shader.aberration": "Chromatic Aberration",
    "shader.vignette": "Vignette",
    "shader.grain": "Film Grain",

    // Reaction tab
    "react.g1": "Audio & Beat Reaction",
    "react.intro": "Directly controls how strongly the generated GLSL code reacts to bass, mids, highs and detected beats, frame-synced in preview and MP4 export.",
    "react.overall": "Overall Reactivity",
    "react.beatSurge": "Beat Surge (Time Warp on Kick)",
    "react.bassMorph": "Bass Morph (Fractal Shape)",
    "react.colorPulse": "Color Pulse on Beat",
    "react.beatFlash": "Light & Glow Flash on Hit",
    "react.gFx": "Demoscene Layers & Beat FX",
    "react.particles": "3D Particles & Embers (4K+)",
    "react.shockwave": "3D Shockwave & Scan (4K+)",
    "react.offIn1k": "off in 1K",
    "react.beatZoom": "Beat Zoom (Camera Punch)",
    "react.kaleido": "Kaleidoscope Mirror FX",
    "react.off": "Off",
    "react.g2": "Beat Detection",
    "react.sensitivity": "Beat Sensitivity",
    "react.detectedBpm": "Detected BPM",
    "react.detectedBeats": "Detected Beats",
    "react.hits": "{n} hits",
    "react.analysisRate": "Analysis Rate",
    "react.analysisVal": "120 Hz (frame-accurate)",

    // Music tab
    "music.gSrc": "Audio Source",
    "music.mode": "Mode",
    "music.mode.synth": "Generated Music",
    "music.mode.file": "Own Music",
    "music.mode.silent": "Silent",
    "music.gFile": "Upload Your Own Music (Beat Sync)",
    "music.loaded": "Audio loaded",
    "music.bpmDetected": "{bpm} BPM detected",
    "music.dropPrompt": "Drop an MP3, WAV, OGG, FLAC or M4A file here or choose one.",
    "music.pick": "Select Music",
    "music.fullLen": "Full song length ({time})",
    "music.lenSet": "Clip length set to {time}.",
    "music.offset": "Song Start Offset",
    "music.duration": "Clip Duration",
    "music.volume": "Volume",
    "music.gGen": "Procedural Synthesizer",
    "music.genre": "Music Genre",
    "music.bpm": "Tempo (BPM)",
    "music.key": "Root Key",
    "music.scale": "Scale",
    "music.energy": "Energy / Intensity",
    "music.bars": "{sec} s ({bars} bars)",
    "music.loop": "Seamless Loop (Bar & Frame Sync)",
    "music.roll": "New Melody & Beats",
    "music.mixer": "Mixer",
    "music.gSilent": "Silent Mode",
    "music.virtualBpm": "Virtual Tempo (BPM)",

    // GLSL tab
    "code.g1": "Live GLSL Fragment Shader ({bytes} bytes core code)",
    "code.hint": "Every seed generates real WebGL2 GLSL code. Edit it live (Ctrl+Enter to apply) or export it as a compact standalone HTML file.",
    "code.apply": "Apply (Live)",
    "code.readable": "Readable View",
    "code.minified": "{tier} Minified",
    "code.copy": "Copy",
    "code.reset": "Reset",
    "code.errPrefix": "Error:\n{err}",
    "code.compiled": "✓ Compiled in {ms} ms · {name} · Uniforms: uTime, uRes, uBass, uMid, uHigh, uBeat, uBeatPhase",
    "code.compiledLive": "✓ Live compiled in {ms} ms",
    "code.toastApplied": "GLSL shader applied live.",
    "code.toastCopied": "GLSL code copied to clipboard.",
    "code.toastCopyErr": "Copy failed.",
    "code.toastReset": "Original shader restored.",
    "code.gHtml": "Standalone {tier} WebGL Demo",
    "code.saveHtml": "Save as compact {tier} HTML file",

    // Export tab
    "export.g1": "Video Format",
    "export.aspect": "Aspect Ratio",
    "export.resolution": "Resolution (Short Edge)",
    "export.fps": "Frame Rate (FPS)",
    "export.quality": "Quality",
    "export.q.low": "Fast",
    "export.q.medium": "Medium",
    "export.q.high": "High",
    "export.encoder": "Encoder",
    "export.enc.auto": "Auto (GPU)",
    "export.enc.nvenc": "NVENC GPU",
    "export.enc.cpu": "CPU",
    "export.output": "Output: {w} × {h} px{tag} · {fps} fps · {frames} frames",
    "export.gHdr": "HDR (10-Bit Rec.2020)",
    "export.hdrMode": "Dynamic Range",
    "export.hdr.sdr": "SDR 8-Bit",
    "export.hdr.hdr10": "HDR10 (PQ)",
    "export.hdr.hlg": "HLG",
    "export.hdrCodec": "HDR Codec (10-Bit)",
    "export.hdrPeak": "Peak Luminance",
    "export.hdrBoost": "HDR Highlight Boost",
    "export.hdrPreview": "Studio Preview",
    "export.hdrPrev.sdr": "Normal (SDR)",
    "export.hdrPrev.hdr": "Live HDR",
    "export.hdrPrev.heatmap": "Heatmap",
    "export.hdrDisplayYes": "✓ HDR display detected – Live HDR outputs real luminance (>203 nits) straight to your TV/monitor. Tip: click the HDR badge at top-left for instant A/B toggling.",
    "export.hdrDisplayNo": "SDR display detected (Windows HDR appears off) – Live HDR shines best on an active HDR TV or monitor.",
    "export.hdrLiveUnsupported": "Note: Live HDR canvas (WebGPU) is unavailable in this browser – preview stays SDR, while exports remain true 10-bit HDR.",
    "export.displayLabel": "Display",
    "export.displayHdrReady": "HDR detected (Live HDR ready)",
    "export.displayHdrOnly": "HDR detected (no WebGPU)",
    "export.displaySdr": "SDR monitor",
    "hud.hdrToggleTitle": "Click to toggle between Live HDR and normal SDR preview",
    "export.hdrNoteOff": "Standard 8-bit SDR (Rec.709 / H.264) – universal compatibility on every screen.",
    "export.hdrNoteHdr10": "True 10-bit HDR10 (Rec.2020 · ST 2084 PQ · up to {peak} nits) + mastering metadata. Ideal for OLED/HDR displays, TVs, YouTube HDR & VLC. PNG snapshots automatically export as 16-bit HDR PNG.",
    "export.hdrNoteHlg": "True 10-bit HLG (Rec.2020 · ARIB STD-B67). Adapts gracefully to both HDR and SDR screens. PNG snapshots automatically export as 16-bit HDR PNG.",
    "export.hdrHeatmapLegend": "Heatmap: Gray = SDR (≤203 nits) · Cyan/Green = 203–450 · Gold/Orange = 450–800 · Magenta/White = 800+ nits.",
    "export.hdrNoFloat": "Note: This GPU does not support 16-bit float render targets; HDR dynamic range is limited.",
    "export.hdrNoEncoder": "Warning: No 10-bit HDR encoder found for this codec.",
    "export.hdrServerOld": "Note: The local server is still running an older version (without HDR). Please run Start.bat (or Stop.bat → Start.bat) and reload this page.",
    "export.gStereo": "Stereo 3D (VR / 3D TV / Projector)",
    "export.stereo": "Stereo 3D",
    "export.stereoDepth": "3D Depth (Eye Separation)",
    "export.stereoPreview": "Studio Preview",
    "export.prev.2d": "2D normal",
    "export.prev.layout": "SBS / TAB",
    "export.prev.anaglyph": "Red-Cyan 3D",
    "export.order.sbs": "Left eye on left",
    "export.order.tb": "Left eye on top",
    "export.stereoFallback": " (4096 px limit: automatically adjusted to half layout)",
    "export.stereoNoteOn": "Export: {w} × {h} px · {tag} · {order}. MP4 & PNG include both eyes + stereo metadata.{fb}",
    "export.stereoNoteOff": "Standard 2D image. Pick a 3D layout for VR headsets (Quest / Vision / Pico), 3D TVs or YouTube 3D.",
    "export.g2": "Actions & System Status",
    "export.localServer": "Local Server",
    "export.active": "active",
    "export.unreachable": "unreachable",
    "export.ffmpegReadyBoth": "ready (NVENC + x264)",
    "export.ffmpegReadyCpu": "ready (x264)",
    "export.ffmpegMissing": "missing",

    // Export modal
    "modal.title": "Export MP4 Video",
    "modal.loopTag": " · Seamless loop",
    "modal.ready": "Ready. Thanks to lightweight GPU shaders, export usually takes just a few seconds.",
    "modal.noServer": "Local server or FFmpeg unreachable. Please launch the app via Start.bat.",
    "modal.close": "Close",
    "modal.cancel": "Cancel",
    "modal.start": "Start Export",
    "modal.download": "Download MP4",
    "modal.finishing": "Finalizing MP4 (muxing audio & faststart)…",
    "modal.progress": "Frame {frame} / {total} · {fps} fps render speed · ~{eta} s left",
    "modal.resFile": "File",
    "modal.resVideo": "Video",
    "modal.resAudio": "Audio",
    "modal.noAudio": "no audio",
    "modal.resSize": "Size",
    "modal.resTime": "Export Time",
    "modal.savedIn": "Saved in the <code>exports</code> folder.",
    "modal.done": "Done!",
    "modal.aborted": "Export canceled.",
    "modal.failed": "Export failed: {msg}",

    // Dropzone & toasts
    "drop.hint": "Drop an audio file (MP3/WAV/OGG/FLAC) or project JSON here",
    "toast.favSaved": "Saved to favorites.",
    "toast.thumbErr": "Thumbnail could not be rendered: {msg}",
    "toast.png3d": "3D PNG ({tag}) saved.",
    "toast.pngHdr": "16-bit HDR PNG ({tag}) saved.",
    "toast.png": "PNG still frame saved.",
    "toast.noWav": "No audio available (Silent mode).",
    "toast.htmlExported": "Standalone HTML exported ({kb} KB).",
    "toast.projLoaded": "Project loaded.",
    "toast.projErr": "Could not load project: {msg}",
    "toast.audioTooBig": "Audio file is larger than 250 MB.",
    "toast.audioDecoding": "Decoding audio & detecting beats…",
    "toast.audioLoaded": "\"{name}\" loaded. Shader now reacts to bass, mids, highs & beats.",
    "toast.audioErr": "Could not decode audio: {msg}",

    // Studio & renderer internals
    "studio.synth": "Synthesizing music…",
    "studio.analyze": "Analyzing beats & spectrum…",
    "studio.audioErr": "Audio error: {msg}",
    "studio.wsOpenErr": "Could not open frame stream",
    "studio.wsConnErr": "Frame stream connection error",
    "studio.wsLost": "Connection to local export service lost.",
    "studio.wsClosed": "Local export service closed the stream.",
    "studio.wsTimeout": "Timed out while sending video frames.",
    "studio.aborted": "Canceled",
    "studio.frameUploadErr": "Frame upload failed",
    "studio.frameMismatch": "Only {got} of {total} frames received.",
    "err.webgl2": "WebGL 2 is not available. Please use Chrome or Edge with hardware acceleration enabled.",
  },
};

export function t(key, params) {
  const dict = STRINGS[currentLang] || STRINGS.de;
  let str = dict[key] ?? STRINGS.de[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

// ------------------------------------------------------------------ Localized Catalog Lookups
const EN_FAMILIES = {
  apollonian: {
    label: "Apollonian Fractal",
    short: "Apollonian",
    desc: "3D sphere-inversion fractals in the spirit of 1KB demos: organic, metallic, endless depth.",
  },
  mandelbox: {
    label: "Mandelbox / KIFS",
    short: "Mandelbox",
    desc: "Alien architecture and folded geometric cathedrals with crisp directional lighting.",
  },
  gyroid: {
    label: "Organic Gyroid",
    short: "Gyroid",
    desc: "Minimal-surface caverns, iridescent coral lattices and infinite organic tunnels.",
  },
  plasma: {
    label: "Volumetric Plasma",
    short: "Plasma",
    desc: "Glowing 1KB volumetric clouds, laser swirls and cosmic light fields.",
  },
  kaleido: {
    label: "Kaleido Tunnel",
    short: "Kaleido",
    desc: "Symmetric mirror tunnels with pulsing light rings locked to the beat.",
  },
  menger: {
    label: "Menger Architecture",
    short: "Menger",
    desc: "Infinite Escher sponges and luminous cyber corridors.",
  },
  warp: {
    label: "Liquid Warp",
    short: "Warp",
    desc: "Iridescent fluid fractals, caustics and psychedelic wave interference.",
  },
  mandelbulb: {
    label: "Mandelbulb 3D",
    short: "Mandelbulb",
    desc: "Sculptural 3D fractal organisms with jewel tones and rim lighting.",
  },
  lattice: {
    label: "Cyber Lattice",
    short: "Lattice",
    desc: "Glowing 3D wireframe grids, circuit structures and neon rings.",
  },
  singularity: {
    label: "Singularity",
    short: "Vortex",
    desc: "Gravitational lensing, glowing accretion disks and spacetime vortices.",
  },
  cybercity: {
    label: "Neon Megacity",
    short: "Megacity",
    desc: "Futuristic skyscraper canyon with glowing window grids, sky traffic & haze.",
  },
  crystal: {
    label: "Crystal Cavern",
    short: "Crystal",
    desc: "Prismatic crystal cathedral with rainbow dispersion and luminous veins.",
  },
};

const EN_TIERS = {
  "1k": {
    title: "1K · Pure",
    desc: "Pure, ultra-compact fractal code (~1 KB). Minimalist, crisp and blazing fast.",
  },
  "4k": {
    title: "4K · Intro",
    desc: "Adds surface micro-detail, dual-point lighting, subtle 3D dust and beat shockwaves.",
  },
  "16k": {
    title: "16K · Demo",
    desc: "Adds floating 3D rings/monoliths, iridescent reflections, light mist and wider sound.",
  },
  "64k": {
    title: "64K · Production",
    desc: "Maximum richness: 3D particle mist, glowing energy veins, light beams, laser scans & full mix.",
  },
};

const EN_PALETTES = {
  apollonian: "Apollonian Gold & Cobalt",
  cobaltGold: "Deep Blue & Amber",
  cyberNeon: "Cyber Magenta & Cyan",
  bioDeep: "Bioluminescence",
  molten: "Obsidian & Ember",
  opal: "Iridescent Opal",
  acidChrome: "Acid Emerald",
  ultraviolet: "Ultraviolet",
  solar: "Solar Plasma",
  arctic: "Arctic Crystal",
  copperTeal: "Copper & Teal",
  sakura: "Sakura Chrome",
  infrared: "Thermal Infrared",
  monochromeGold: "Platinum & Gold",
};

const EN_GENRES = {
  psytrance: "Psytrance / Fractal",
  techno: "Acid Techno",
  synthwave: "Synthwave / Outrun",
  dnb: "Drum & Bass",
  cyberpunk: "Cyberpunk / Industrial",
  deephouse: "Hypnotic Deep House",
  idm: "Glitch / IDM",
  ambient: "Cosmic Ambient",
};

const EN_SCALES = {
  minor: "Minor",
  phrygian: "Phrygian (Psy)",
  dorian: "Dorian",
  harmonicMinor: "Harmonic Minor",
  lydian: "Lydian (Cosmic)",
  pentatonic: "Pentatonic",
};

const EN_ASPECTS = {
  "16:9": "16:9 Landscape",
  "9:16": "9:16 Vertical (Reels/Shorts)",
  "1:1": "1:1 Square",
  "4:5": "4:5 Portrait",
  "21:9": "21:9 Cinema",
};

const EN_STEREO = {
  off: "Off (2D)",
  sbs: "Side by Side, full width (Full SBS)",
  "sbs-half": "Side by Side, half width (Half SBS)",
  tb: "Top & Bottom, full height (Full TAB)",
  "tb-half": "Top & Bottom, half height (Half TAB)",
};

const EN_HDR_MODES = {
  sdr: "SDR (8-Bit Standard)",
  hdr10: "HDR10 (10-Bit PQ · Recommended)",
  hlg: "HLG (10-Bit Hybrid Log-Gamma)",
};

const EN_HDR_CODECS = {
  hevc: "HEVC / H.265 (10-Bit)",
  av1: "AV1 (10-Bit)",
};

const EN_SHADER_NAMES = {
  "Gyroid Organik": "Organic Gyroid",
  "Volumetrisches Plasma": "Volumetric Plasma",
  "Menger Architektur": "Menger Architecture",
  "Flüssig-Warp Fraktal": "Liquid Warp Fractal",
  "Cyber-Gitter": "Cyber Lattice",
  "Gravitations-Singularität": "Gravitational Singularity",
  "Neon-Megacity": "Neon Megacity",
  "Kristall-Grotte": "Crystal Cavern",
  "Eigener Shader": "Custom Shader",
};

export function trFamilyLabel(id) {
  if (currentLang === "en" && EN_FAMILIES[id]) return EN_FAMILIES[id].label;
  return FAMILIES[id]?.label || id;
}

export function trFamilyShort(id) {
  if (currentLang === "en" && EN_FAMILIES[id]) return EN_FAMILIES[id].short;
  return FAMILIES[id]?.short || id;
}

export function trFamilyDesc(id) {
  if (currentLang === "en" && EN_FAMILIES[id]) return EN_FAMILIES[id].desc;
  return FAMILIES[id]?.desc || "";
}

export function trTierTitle(id) {
  if (currentLang === "en" && EN_TIERS[id]) return EN_TIERS[id].title;
  return DETAIL_TIERS[id]?.title || id;
}

export function trTierDesc(id) {
  if (currentLang === "en" && EN_TIERS[id]) return EN_TIERS[id].desc;
  return DETAIL_TIERS[id]?.desc || "";
}

export function trPalette(id) {
  if (currentLang === "en" && EN_PALETTES[id]) return EN_PALETTES[id];
  return PALETTES[id]?.label || id;
}

export function trGenre(id) {
  if (currentLang === "en" && EN_GENRES[id]) return EN_GENRES[id];
  return MUSIC_GENRES[id]?.label || id;
}

export function trScale(id) {
  if (currentLang === "en" && EN_SCALES[id]) return EN_SCALES[id];
  return SCALES[id]?.label || id;
}

export function trAspect(id) {
  if (currentLang === "en" && EN_ASPECTS[id]) return EN_ASPECTS[id];
  return ASPECTS[id]?.label || id;
}

export function trStereo(id) {
  if (currentLang === "en" && EN_STEREO[id]) return EN_STEREO[id];
  return STEREO_MODES[id]?.label || id;
}

export function trHdrMode(id) {
  if (currentLang === "en" && EN_HDR_MODES[id]) return EN_HDR_MODES[id];
  return HDR_MODES[id]?.label || id;
}

export function trHdrCodec(id) {
  if (currentLang === "en" && EN_HDR_CODECS[id]) return EN_HDR_CODECS[id];
  return HDR_CODECS[id]?.label || id;
}

export function trShaderName(shaderOrName) {
  const raw = typeof shaderOrName === "string" ? shaderOrName : shaderOrName?.name || "";
  if (currentLang !== "en") return raw;
  if (EN_SHADER_NAMES[raw]) return EN_SHADER_NAMES[raw];
  if (raw.startsWith("Kaleido-Kaustik ")) return raw.replace("Kaleido-Kaustik ", "Kaleido Caustics ");
  return raw;
}

export function trRecipeTitle(recipe) {
  const fam = trFamilyShort(recipe.family);
  const music =
    recipe.audioSource === "file"
      ? recipe.audioName || t("common.ownMusic")
      : recipe.audioSource === "synth"
      ? `${trGenre(recipe.musicGenre)} ${recipe.bpm} BPM`
      : t("common.silent");
  return `${fam} · #${recipe.seed} · ${music}`;
}
