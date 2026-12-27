import { describe, expect, it } from 'vitest';
import { zeroMp4CreationTimes,
  pickStoryFormat,
  pickStoryMime,
  STORY_MIME_CANDIDATES,
  STORY_FORMATS,
  STORY_SEC,
  STORY_DURATIONS,
  clampStoryDuration,
  STORY_W,
  STORY_H,
  storyVideoFormat,
  storyVideoReady,
  pickWebCodecFormat,
  STORY_WEBCODEC_FORMATS,
  STORY_SAFE,
  storyFadeAlpha,
} from '../src/render/exportVideo';

describe('M13 story video export support (cross-device)', () => {
  it('is a 9:16, 15 second, 1080x1920 story clip with three 5 s acts', () => {
    expect(STORY_W).toBe(1080);
    expect(STORY_H).toBe(1920);
    expect(STORY_W / STORY_H).toBeCloseTo(9 / 16, 6);
    expect(STORY_SEC).toBe(15);
  });

  it('offers HEVC (H.265) MP4 first, then H.264 MP4 and WebM fallbacks', () => {
    expect(STORY_MIME_CANDIDATES.length).toBeGreaterThanOrEqual(5);
    for (const m of STORY_MIME_CANDIDATES) expect(m.startsWith('video/mp4;codecs=hvc1')).toBe(true);
    expect(STORY_MIME_CANDIDATES[0]).toContain('mp4a.40.2');
    expect(STORY_FORMATS[0].hevc).toBe(true);
    expect(STORY_FORMATS[0].ext).toBe('mp4');
    expect(STORY_FORMATS.some((f) => f.codec === 'H.264' && f.ext === 'mp4')).toBe(true);
    expect(STORY_FORMATS.some((f) => f.ext === 'webm')).toBe(true);
    expect(pickStoryFormat(() => true)).toBe(STORY_FORMATS[0]);
    expect(pickStoryMime(() => true)).toBe(STORY_FORMATS[0].mime);
  });

  it('falls back across devices: HEVC -> H.264 MP4 -> WebM', () => {
    const hevc = pickStoryFormat((m) => m.includes('hvc1'));
    expect(hevc?.codec).toBe('HEVC');
    const h264 = pickStoryFormat((m) => m.includes('avc1') || m === 'video/mp4');
    expect(h264?.codec).toBe('H.264');
    expect(h264?.ext).toBe('mp4');
    const generic = pickStoryFormat((m) => m === 'video/mp4');
    expect(generic?.ext).toBe('mp4');
    const webm = pickStoryFormat((m) => m.includes('webm'));
    expect(webm?.ext).toBe('webm');
    expect(webm?.hevc).toBe(false);
    expect(pickStoryFormat(() => false)).toBeNull();
  });

  it('returns null without a working MediaRecorder/canvas (node, unsupported browsers)', () => {
    expect(pickStoryMime()).toBeNull();
    expect(storyVideoFormat()).toBeNull();
    expect(storyVideoReady()).toBe(false);
  });

  it('prefers HEVC in the WebCodecs encoder list and resolves null in node', async () => {
    expect(STORY_WEBCODEC_FORMATS[0].hevc).toBe(true);
    expect(STORY_WEBCODEC_FORMATS[0].muxCodec).toBe('hevc');
    expect(STORY_WEBCODEC_FORMATS.some((f) => f.muxCodec === 'avc')).toBe(true);
    expect(await pickWebCodecFormat()).toBeNull();
  });

  it('keeps text inside the Instagram Story safe zone (60 sides, 250 top, 340 bottom)', () => {
    expect(STORY_SAFE).toEqual({ x: 60, y: 250, w: 960, h: 1330 });
    expect(STORY_SAFE.x + STORY_SAFE.w).toBe(1080 - 60);
    expect(STORY_SAFE.y + STORY_SAFE.h).toBe(1920 - 340);
  });

  it('eases fade-to-black in at the start and out at the end', () => {
    expect(storyFadeAlpha(0)).toBe(1);
    expect(storyFadeAlpha(-1)).toBe(1);
    expect(storyFadeAlpha(0.45)).toBeCloseTo(0.5, 3);
    expect(storyFadeAlpha(0.9)).toBe(0);
    expect(storyFadeAlpha(7.5)).toBe(0);
    expect(storyFadeAlpha(14.0)).toBe(0);
    expect(storyFadeAlpha(14.5)).toBeCloseTo(0.5, 3);
    expect(storyFadeAlpha(15)).toBe(1);
    let prev = 1;
    for (let t = 0; t <= 0.9; t += 0.05) {
      const a = storyFadeAlpha(t);
      expect(a).toBeLessThanOrEqual(prev + 1e-9);
      prev = a;
    }
  });

  it('offers 10, 15 and 20 second story lengths with a 15 s default', () => {
    expect(STORY_DURATIONS).toEqual([10, 15, 20]);
    expect(STORY_SEC).toBe(15);
    expect(clampStoryDuration(10)).toBe(10);
    expect(clampStoryDuration(20)).toBe(20);
    expect(clampStoryDuration(undefined)).toBe(15);
    expect(clampStoryDuration(12)).toBe(15);
    expect(storyFadeAlpha(9.5, 10)).toBeCloseTo(0.5, 3);
    expect(storyFadeAlpha(10, 10)).toBe(1);
    expect(storyFadeAlpha(19.5, 20)).toBeCloseTo(0.5, 3);
    expect(storyFadeAlpha(20, 20)).toBe(1);
  });

  it('survives a throwing isTypeSupported probe', () => {
    expect(pickStoryMime((m) => {
      if (m === STORY_FORMATS[0].mime) throw new Error('bad codec');
      return m === STORY_FORMATS[1].mime;
    })).toBe(STORY_FORMATS[1].mime);
  });
});

describe('zeroMp4CreationTimes', () => {
  it('zeros mvhd/tkhd/mdhd creation and modification times without touching video bytes', () => {
    const buf = new ArrayBuffer(128);
    const v = new DataView(buf);
    v.setUint32(0, 16); new Uint8Array(buf).set([0x66, 0x74, 0x79, 0x70], 4);
    v.setUint32(16, 112); new Uint8Array(buf).set([0x6d, 0x6f, 0x6f, 0x76], 20);
    v.setUint32(24, 104); new Uint8Array(buf).set([0x6d, 0x76, 0x68, 0x64], 28);
    v.setUint32(32, 0); // version/flags
    v.setUint32(36, 0x01020304); v.setUint32(40, 0x05060708);
    v.setUint32(44, 1000); // timescale survives
    const out = new DataView(zeroMp4CreationTimes(buf));
    expect(out.getUint32(36)).toBe(0);
    expect(out.getUint32(40)).toBe(0);
    expect(out.getUint32(44)).toBe(1000);
    expect(String.fromCharCode(out.getUint8(20), out.getUint8(21), out.getUint8(22), out.getUint8(23))).toBe('moov');
  });
});
