// True 16-bit HDR PNG Encoder (W3C PNG 3rd Edition: RGB16BE + cICP + mDCv + cLLi)
// Encodes PQ (HDR10) or HLG Rec.2020 normalized [0..1] RGBA float frames directly in browser or Node.

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = data ? data.length : 0;
  const out = new Uint8Array(12 + len);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  if (len) out.set(data, 8);
  dv.setUint32(8 + len, crc32(out.subarray(4, 8 + len)), false);
  return out;
}

async function zlibCompress(raw) {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const writeDone = writer.write(raw).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  await writeDone;
  const res = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    res.set(c, off);
    off += c.length;
  }
  return res;
}

/**
 * Encode bottom-up WebGL RGBA float [0..1] (already PQ or HLG Rec.2020 encoded) into a 16-bit HDR PNG Blob/Uint8Array.
 * @param {Float32Array} rgbaFloat - Bottom-up RGBA float pixels (length = width * height * 4)
 * @param {number} width
 * @param {number} height
 * @param {{ mode?: "hdr10" | "hlg", peakNits?: number }} opts
 */
export async function encodeHdrPngBytes(rgbaFloat, width, height, { mode = "hdr10", peakNits = 1000 } = {}) {
  const rowBytes = width * 6; // 3 channels * 2 bytes (16-bit BE)
  const raw = new Uint8Array(height * (1 + rowBytes));
  const rowTmp = new Uint8Array(rowBytes);

  for (let y = 0; y < height; y++) {
    // Flip vertically from bottom-up WebGL readPixels to top-down PNG
    const srcRow = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const di = x * 6;
      const r = Math.max(0, Math.min(65535, Math.round(rgbaFloat[si] * 65535)));
      const g = Math.max(0, Math.min(65535, Math.round(rgbaFloat[si + 1] * 65535)));
      const b = Math.max(0, Math.min(65535, Math.round(rgbaFloat[si + 2] * 65535)));
      rowTmp[di] = r >>> 8;
      rowTmp[di + 1] = r & 0xff;
      rowTmp[di + 2] = g >>> 8;
      rowTmp[di + 3] = g & 0xff;
      rowTmp[di + 4] = b >>> 8;
      rowTmp[di + 5] = b & 0xff;
    }
    // PNG Filter type 1 (Sub, bpp = 6) compresses smooth 16-bit gradients dramatically better
    const dstRow = y * (1 + rowBytes);
    raw[dstRow] = 1;
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= 6 ? rowTmp[i - 6] : 0;
      raw[dstRow + 1 + i] = (rowTmp[i] - left) & 0xff;
    }
  }

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 16; // 16-bit per channel
  ihdr[9] = 2; // RGB
  ihdr[10] = 0; // Deflate
  ihdr[11] = 0; // Adaptive filtering
  ihdr[12] = 0; // No interlace

  // cICP: Rec.2020 (9), ST 2084 PQ (16) or HLG (18), Identity RGB (0), Full range (1)
  const cicp = new Uint8Array([9, mode === "hlg" ? 18 : 16, 0, 1]);

  const chunks = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk("IHDR", ihdr),
    makeChunk("cICP", cicp),
  ];

  if (mode === "hdr10") {
    const peak = Math.max(400, Math.min(10000, Math.round(peakNits || 1000)));
    // mDCv: Display-P3 mastering primaries (R, G, B, WP in 0.00002 units) + peak/min luminance in 0.0001 cd/m^2
    const mdcv = new Uint8Array(24);
    const mdv = new DataView(mdcv.buffer);
    mdv.setUint16(0, 34000, false); // R x (0.680)
    mdv.setUint16(2, 16000, false); // R y (0.320)
    mdv.setUint16(4, 13250, false); // G x (0.265)
    mdv.setUint16(6, 34500, false); // G y (0.690)
    mdv.setUint16(8, 7500, false); // B x (0.150)
    mdv.setUint16(10, 3000, false); // B y (0.060)
    mdv.setUint16(12, 15635, false); // D65 x (0.3127)
    mdv.setUint16(14, 16450, false); // D65 y (0.3290)
    mdv.setUint32(16, peak * 10000, false);
    mdv.setUint32(20, 1, false);
    chunks.push(makeChunk("mDCv", mdcv));

    // cLLi: MaxCLL and MaxFALL in 0.0001 cd/m^2
    const clli = new Uint8Array(8);
    const cdv = new DataView(clli.buffer);
    cdv.setUint32(0, peak * 10000, false);
    cdv.setUint32(4, Math.round(peak * 0.4) * 10000, false);
    chunks.push(makeChunk("cLLi", clli));
  }

  const idat = await zlibCompress(raw);
  chunks.push(makeChunk("IDAT", idat));
  chunks.push(makeChunk("IEND", null));

  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export async function encodeHdrPngBlob(rgbaFloat, width, height, opts) {
  const bytes = await encodeHdrPngBytes(rgbaFloat, width, height, opts);
  return new Blob([bytes], { type: "image/png" });
}
