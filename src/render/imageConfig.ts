/** Lightweight image-export ratio constants shared by the PNG exporter and the More sheet. */
export const IMAGE_RATIOS = ['4:5', '1:1', '9:16'] as const;
export type ImageRatio = (typeof IMAGE_RATIOS)[number];
/** 4:5 portrait feed post is the default Instagram image shape. */
export const DEFAULT_IMAGE_RATIO: ImageRatio = '4:5';
export const IMAGE_LONG_EDGE = 2560;
/** Fixed-ratio stills use a phone-like mark scale so exports look identical on every device. */
export const IMAGE_POINT_REFERENCE_WIDTH = 390;

export function isImageRatio(v: unknown): v is ImageRatio {
  return v === '4:5' || v === '1:1' || v === '9:16';
}

/** Exact long-edge-2560 dimensions for the three Instagram ratios. */
export function imageRatioDims(ratio: ImageRatio, longEdge: number = IMAGE_LONG_EDGE): { width: number; height: number } {
  const edge = Math.max(1, Math.round(longEdge));
  if (ratio === '1:1') return { width: edge, height: edge };
  if (ratio === '4:5') return { width: Math.max(1, Math.round((edge * 4) / 5)), height: edge };
  return { width: Math.max(1, Math.round((edge * 9) / 16)), height: edge };
}

/** Filename-safe ratio tag: 4:5 -> 4x5. */
export function imageRatioFileTag(ratio: ImageRatio): string {
  return ratio.replace(':', 'x');
}
