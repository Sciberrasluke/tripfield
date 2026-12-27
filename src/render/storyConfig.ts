/** Lightweight story-export capability checks and timing shared by UI and export modules. */
export const STORY_SEC = 15;
/** Story clip lengths offered in the More sheet. */
export const STORY_DURATIONS = [10, 15, 20] as const;
export type StoryDuration = (typeof STORY_DURATIONS)[number];
/** Coerce a requested length to one of the supported story durations (default 15 s). */
export function clampStoryDuration(sec: number | undefined): StoryDuration {
  return sec === 10 || sec === 15 || sec === 20 ? sec : STORY_SEC;
}

/** True when this browser can export a story clip by at least one path (WebCodecs or MediaRecorder). */
export function storyVideoReady(): boolean {
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') return false;
  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') return true;
  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return false;
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return false;
  for (const mime of ['video/mp4;codecs=hvc1.1.6.L120.B0', 'video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']) {
    try { if (MediaRecorder.isTypeSupported(mime)) return true; } catch { /* try next */ }
  }
  return false;
}
