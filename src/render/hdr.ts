/**
 * Native HDR master math and capability helpers (Option A).
 *
 * The live WebGL canvas stays 8-bit SDR. The offline HDR path renders the scene into a
 * linear-light float target, preserves additive values above 1.0, grades through a
 * Rec.2020 / PQ (SMPTE 2084) curve with an SDR-white reference at 203 nits and a
 * 1000-nit highlight shoulder, then packs to 10-bit limited-range YCbCr 4:2:0 for
 * HEVC Main10 HDR10 export. If float render targets or Main10 encoding are unavailable,
 * callers fall back to the existing SDR export.
 */
import { HDR_PEAK_NITS, HDR_SDR_WHITE_NITS, type HdrFrame } from './hdrConstants';

export { HDR_PEAK_NITS, HDR_SDR_WHITE_NITS };
export type { HdrFrame };

export interface HdrYuvFrame {
  /** Reusable 10-bit limited-range I420P10 buffer: Y plane then Cb then Cr (Uint16 little-endian). */
  yuv: Uint16Array;
  /** Maximum channel light level in nits for this frame (MaxCLL candidate). */
  maxNits: number;
  /** Average of per-pixel peak light level in nits (conservative MaxFALL candidate). */
  avgNits: number;
}

export interface HdrEncoderFormat {
  codec: string;
  label: 'HEVC Main10';
}

const HDR_ENCODER_CANDIDATES = ['hvc1.2.4.L153.B0', 'hvc1.2.4.L120.B0', 'hev1.2.4.L153.B0'] as const;
let hdrEncoderProbe: Promise<HdrEncoderFormat | null> | null = null;

/**
 * Pack one bottom-up PQ RGBA float frame into top-down limited-range 10-bit I420.
 * Input dimensions must be even and at least 2x2 (story video is 1080x1920).
 */
export function packHdrPqToYuv420p10(
  pixels: Float32Array,
  width: number,
  height: number,
  out?: Uint16Array,
): HdrYuvFrame {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w < 2 || h < 2 || (w & 1) !== 0 || (h & 1) !== 0) {
    throw new Error('HDR pack requires even dimensions of at least 2x2');
  }
  const cW = w >> 1;
  const cH = h >> 1;
  const ySize = w * h;
  const cSize = cW * cH;
  const yuv = out && out.length === ySize + 2 * cSize ? out : new Uint16Array(ySize + 2 * cSize);
  let maxPeak = 0;
  let nitsSum = 0;
  const invPixels = 1 / (w * h);
  // 2x2 blocks in top-down order; readback rows are bottom-up.
  for (let by = 0; by < cH; by++) {
    const sy0 = h - 1 - by * 2;
    const row0 = sy0 * w;
    const row1 = (sy0 - 1) * w;
    const outRow0 = by * 2 * w;
    const outRow1 = outRow0 + w;
    const cRow = by * cW;
    for (let bx = 0; bx < cW; bx++) {
      const x = bx * 2;
      let cbSum = 0;
      let crSum = 0;
      for (let k = 0; k < 4; k++) {
        const px = ((k < 2 ? row0 : row1) + x + (k & 1)) * 4;
        const rawR = pixels[px];
        const rawG = pixels[px + 1];
        const rawB = pixels[px + 2];
        const rp = rawR > 0 && rawR <= 1 ? rawR : rawR > 1 ? 1 : 0;
        const gp = rawG > 0 && rawG <= 1 ? rawG : rawG > 1 ? 1 : 0;
        const bp = rawB > 0 && rawB <= 1 ? rawB : rawB > 1 ? 1 : 0;
        const rawPeak = pixels[px + 3];
        const peak = rawPeak > 0 && rawPeak <= 1 ? rawPeak : rawPeak > 1 ? 1 : 0;
        if (peak > maxPeak) maxPeak = peak;
        if (peak > 0) nitsSum += peak * HDR_PEAK_NITS;
        // BT.2020 non-constant-luminance luma/chroma (Kb 0.0593, Kr 0.2627).
        const y = 0.2627 * rp + 0.678 * gp + 0.0593 * bp;
        cbSum += (bp - y) * 0.5315; // 1 / 1.8814
        crSum += (rp - y) * 0.67815; // 1 / 1.4746
        let y10 = (64 + y * 876 + 0.5) | 0;
        if (y10 < 64) y10 = 64; else if (y10 > 940) y10 = 940;
        yuv[(k < 2 ? outRow0 : outRow1) + x + (k & 1)] = y10;
      }
      let cb10 = (512 + cbSum * 224 + 0.5) | 0; // 896 / 4 = 224
      let cr10 = (512 + crSum * 224 + 0.5) | 0;
      if (cb10 < 64) cb10 = 64; else if (cb10 > 960) cb10 = 960;
      if (cr10 < 64) cr10 = 64; else if (cr10 > 960) cr10 = 960;
      yuv[ySize + cRow + bx] = cb10;
      yuv[ySize + cSize + cRow + bx] = cr10;
    }
  }
  return {
    yuv,
    maxNits: maxPeak * HDR_PEAK_NITS,
    avgNits: nitsSum * invPixels,
  };
}

/**
 * Probe whether this browser can encode HEVC Main10 at story-video dimensions.
 * Cached for the session. Only an actual 1080x1920 probe is trusted because small
 * resolutions can report supported and then fail at encoder creation on some stacks.
 */
export function detectHdrEncoder(): Promise<HdrEncoderFormat | null> {
  if (hdrEncoderProbe) return hdrEncoderProbe;
  hdrEncoderProbe = (async (): Promise<HdrEncoderFormat | null> => {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    for (const codec of HDR_ENCODER_CANDIDATES) {
      try {
        const sup = await VideoEncoder.isConfigSupported({
          codec, width: 1080, height: 1920, bitrate: 10_000_000, framerate: 30,
        });
        if (sup.supported === true) return { codec, label: 'HEVC Main10' };
      } catch {
        // try the next Main10 codec string
      }
    }
    return null;
  })();
  return hdrEncoderProbe;
}
