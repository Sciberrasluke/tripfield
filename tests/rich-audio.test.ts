import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadTrips } from '../src/data/index';
import { buildReplayEvents, buildRichScore, PRESET_KEYS, RICH_MAX_TRIPS } from '../src/audio/schedule';
import type { PresetId } from '../src/render/types';

const trips = loadTrips(new Uint8Array(readFileSync('tests/fixtures/sample.csv')), 'sample.csv').trips;
const tMax = Math.max(...trips.map((t) => t.t0));
const PRESETS: PresetId[] = ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'];
const DUR = 31.5;

describe('v2 generative score (buildRichScore)', () => {
  it('builds a full ambient bed for each view and direction: pad, drone, air, riser, braam, drop', () => {
    for (const preset of PRESETS) {
      const ev = buildRichScore(trips, preset, tMax, 7, { durationSec: DUR, direction: 'forward', styleIndex: 0 });
      expect(ev.length).toBeGreaterThan(60);
      expect(ev.length).toBeLessThan(900);
      for (let i = 1; i < ev.length; i++) expect(ev[i].at).toBeGreaterThanOrEqual(ev[i - 1].at);
      for (const e of ev) {
        expect(Number.isFinite(e.at)).toBe(true);
        expect(e.at).toBeGreaterThanOrEqual(0);
        expect(e.at).toBeLessThanOrEqual(DUR + 1e-6);
        expect(e.gain).toBeGreaterThan(0);
        expect(e.gain).toBeLessThanOrEqual(0.3);
        expect(Math.abs(e.pan)).toBeLessThanOrEqual(1);
        if (e.pitch !== undefined) expect(Number.isFinite(e.pitch)).toBe(true);
      }
      const kinds = new Set(ev.map((e) => e.kind));
      for (const k of ['pad', 'drone', 'air', 'riser', 'braam', 'drop', 'note', 'arrival'] as const) {
        expect(kinds.has(k), `${preset} has ${k}`).toBe(true);
      }
      for (const e of ev.filter((x) => x.kind === 'pad' || x.kind === 'drone' || x.kind === 'air')) {
        expect(e.at).toBe(0);
        expect(e.dur).toBeCloseTo(DUR, 6);
      }
    }
  });

  it('keeps every melodic note inside the preset pentatonic key, with one distinct key per view', () => {
    const roots = new Set<number>();
    for (const preset of PRESETS) {
      const key = PRESET_KEYS[preset];
      roots.add(key.root);
      const ev = buildRichScore(trips, preset, tMax, 3, { durationSec: DUR, direction: 'forward', styleIndex: 0 });
      const allowed = new Set<number>();
      for (let oct = -2; oct <= 4; oct++) for (const s of key.scale) allowed.add(key.root + oct * 12 + s);
      const notes = ev.filter((e) => e.kind === 'note');
      expect(notes.length).toBeGreaterThan(10);
      for (const n of notes) {
        const midi = 69 + 12 * Math.log2((n.pitch as number) / 440);
        const nearest = [...allowed].reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a), allowed.values().next().value as number);
        expect(Math.abs(nearest - midi), `note ${n.pitch} Hz for ${preset}`).toBeLessThan(1e-6);
      }
      expect(ev.filter((e) => e.kind === 'note').length).toBeLessThanOrEqual(RICH_MAX_TRIPS * 2);
    }
    expect(roots.size).toBe(PRESETS.length);

    // The same data in different views takes different note material (not just a changed label).
    const roads = buildRichScore(trips, 'roads', tMax, 3, { durationSec: DUR });
    const city = buildRichScore(trips, 'city', tMax, 3, { durationSec: DUR });
    expect(roads.filter((e) => e.kind === 'note').map((e) => e.pitch)).not.toEqual(city.filter((e) => e.kind === 'note').map((e) => e.pitch));
  });

  it('varies notes with the data: a different export produces a different melody', () => {
    const other = trips.map((t, i) => ({ ...t, hour: (t.hour + 5) % 24, km: (t.km ?? 0) * 1.7 + i, fareRank: t.fareRank === null ? null : 1 - t.fareRank }));
    const a = buildRichScore(trips, 'clock', tMax, 9, { durationSec: DUR }).filter((e) => e.kind === 'note').map((e) => [e.at.toFixed(2), e.pitch]);
    const b = buildRichScore(other, 'clock', tMax, 9, { durationSec: DUR }).filter((e) => e.kind === 'note').map((e) => [e.at.toFixed(2), e.pitch]);
    expect(a.length).toBeGreaterThan(10);
    expect(a).not.toEqual(b);
  });

  it('flips one-shots for the reverse movement while the ambient bed still spans the movement', () => {
    const fwd = buildRichScore(trips, 'roads', tMax, 5, { durationSec: DUR, direction: 'forward', styleIndex: 0 });
    const rev = buildRichScore(trips, 'roads', tMax, 5, { durationSec: DUR, direction: 'reverse', styleIndex: 0 });
    const padF = fwd.find((e) => e.kind === 'pad')!;
    const padR = rev.find((e) => e.kind === 'pad')!;
    expect(padR).toEqual(padF);
    const nf = fwd.filter((e) => e.kind === 'note').map((e) => e.at);
    const nr = rev.filter((e) => e.kind === 'note').map((e) => e.at);
    const lo = Math.min(...nf), hi = Math.max(...nf);
    // Forward melody starts near phraseStart and ends near phraseEnd; reversed is mirrored around DUR.
    expect(lo).toBeLessThan(3);
    expect(hi).toBeGreaterThan(DUR - 3);
    expect(Math.min(...nr)).toBeLessThan(DUR - hi + 3);
    expect(Math.max(...nr)).toBeGreaterThan(DUR - lo - 3);
  });

  it('is deterministic per argument tuple and changes with style or seed without breaking the key', () => {
    const a = buildRichScore(trips, 'city', tMax, 42, { durationSec: DUR, direction: 'forward', styleIndex: 0 });
    const b = buildRichScore(trips, 'city', tMax, 42, { durationSec: DUR, direction: 'forward', styleIndex: 0 });
    expect(a).toEqual(b);
    const c = buildRichScore(trips, 'city', tMax, 42, { durationSec: DUR, direction: 'forward', styleIndex: 2 });
    expect(c).not.toEqual(a);
    expect(c.map((e) => e.kind)).toContain('braam');
  });

  it('the public builder routes options to the rich score, legacy call stays D.1', () => {
    const legacy = buildReplayEvents(trips, 'roads', tMax, 1);
    expect(legacy.some((e) => e.kind === 'chime')).toBe(true);
    expect(legacy.some((e) => e.kind === 'pad')).toBe(false);
    const rich = buildReplayEvents(trips, 'roads', tMax, 1, { durationSec: DUR, direction: 'forward' });
    expect(rich.some((e) => e.kind === 'pad')).toBe(true);
    expect(rich.some((e) => e.kind === 'chime')).toBe(false);
  });

  it('handles empty and tiny exports without NaN', () => {
    expect(buildRichScore([], 'roads', 0, 1, { durationSec: DUR })).toEqual([]);
    const one = [trips[0]];
    const ev = buildRichScore(one, 'compass', one[0].t0, 1, { durationSec: 8, direction: 'reverse', styleIndex: 3 });
    expect(ev.length).toBeGreaterThan(5);
    for (const e of ev) {
      expect(Number.isFinite(e.at)).toBe(true);
      expect(e.at).toBeGreaterThanOrEqual(0);
      expect(e.at).toBeLessThanOrEqual(8 + 1e-6);
      expect(Number.isFinite(e.gain)).toBe(true);
    }
  });

  it('keeps short story acts (10 s / 3) inside their 3.33 s boundary instead of clamping to 4 s', () => {
    const act = 10 / 3;
    const ev = buildRichScore(trips, 'roads', tMax, 7, { durationSec: act, direction: 'forward', styleIndex: 0 });
    expect(ev.some((e) => e.kind === 'note')).toBe(true);
    for (const e of ev) {
      expect(e.at).toBeGreaterThanOrEqual(0);
      expect(e.at).toBeLessThanOrEqual(act + 1e-6);
      if (e.kind !== 'pad' && e.kind !== 'drone' && e.kind !== 'air') {
        expect(e.at, `${e.kind} spilled past the act`).toBeLessThanOrEqual(act + 1e-6);
      }
    }
    for (const e of ev.filter((x) => x.kind === 'pad' || x.kind === 'drone' || x.kind === 'air')) {
      expect(e.dur).toBeCloseTo(act, 4);
    }
  });

});
