/** Shared constants for the offline HDR master path (kept out of the lazy HDR math module). */
export const HDR_PEAK_NITS = 1000;
export const HDR_SDR_WHITE_NITS = 203;

export interface HdrFrame {
  /** RGBA float, bottom-up readback: R'G'B' are PQ Rec.2020, alpha is peak channel nits / 1000. */
  pixels: Float32Array;
  width: number;
  height: number;
}
