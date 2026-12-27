import { describe, expect, it } from 'vitest';
import { derive } from '../src/data/derive';
import {
  TIMEFRAME_IDS,
  isTimeframeId,
  selectTimeframe,
  subtractUTCMonths,
  timeframeCutoff,
  type TimeframeId,
} from '../src/data/timeframe';
import type { Trip, TripBase } from '../src/data/types';

/** UTC ms helper (month is 1-based). */
const utc = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0): number =>
  Date.UTC(y, m - 1, d, h, min, s, ms);

function base(t0: number, overrides: Partial<TripBase> = {}): TripBase {
  return {
    t0, t1: t0 + 20 * 60_000,
    lat0: 3.1466, lng0: 101.695, lat1: 3.162, lng1: 101.712,
    km: 10.3, fare: 11.2, currency: 'MYR',
    provider: 'uber', product: 'UberX', city: 'Kuala Lumpur', status: 'completed', cancelled: false,
    ...overrides,
  };
}

/** Build fully derived Trip rows in the given order (no sorting: callers control order). */
function make(rows: TripBase[]): Trip[] {
  return derive(rows);
}

const ISO = (ms: number): string => new Date(ms).toISOString();

describe('timeframe ids', () => {
  it('lists exactly all, 1y, 6m in order', () => {
    expect(TIMEFRAME_IDS).toEqual(['all', '1y', '6m']);
    expect(TIMEFRAME_IDS).toHaveLength(3);
  });

  it('isTimeframeId accepts only the fixed ids and rejects prototype keys', () => {
    for (const id of TIMEFRAME_IDS) expect(isTimeframeId(id)).toBe(true);
    for (const bad of ['', '2y', '12m', 'ALL', ' all', 'toString', '__proto__', 'constructor', 'hasOwnProperty', null, undefined, 0, 1, {}, [], true]) {
      expect(isTimeframeId(bad)).toBe(false);
    }
  });
});

describe('subtractUTCMonths', () => {
  it('clamps 31 Aug minus 6 months to 29 Feb in a leap year and 28 Feb otherwise', () => {
    expect(ISO(subtractUTCMonths(utc(2024, 8, 31, 12, 34, 56, 789), 6))).toBe('2024-02-29T12:34:56.789Z');
    expect(ISO(subtractUTCMonths(utc(2023, 8, 31, 12, 34, 56, 789), 6))).toBe('2023-02-28T12:34:56.789Z');
  });

  it('clamps 31 Mar and 31 May to the end of February', () => {
    expect(ISO(subtractUTCMonths(utc(2024, 3, 31), 1))).toBe('2024-02-29T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2023, 3, 31), 1))).toBe('2023-02-28T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 5, 31), 3))).toBe('2024-02-29T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2023, 5, 31), 3))).toBe('2023-02-28T00:00:00.000Z');
  });

  it('clamps leap day back to 28 Feb in a common year and keeps it in a leap year', () => {
    expect(ISO(subtractUTCMonths(utc(2024, 2, 29), 12))).toBe('2023-02-28T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 2, 29), 48))).toBe('2020-02-29T00:00:00.000Z');
  });

  it('handles year rollover in both directions', () => {
    expect(ISO(subtractUTCMonths(utc(2024, 1, 31, 9, 15), 1))).toBe('2023-12-31T09:15:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 12, 31), 12))).toBe('2023-12-31T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 1, 15), -1))).toBe('2024-02-15T00:00:00.000Z');
  });

  it('does not clamp when the target month has the day', () => {
    expect(ISO(subtractUTCMonths(utc(2024, 7, 31), 1))).toBe('2024-06-30T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 7, 30), 1))).toBe('2024-06-30T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 7, 29), 1))).toBe('2024-06-29T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 8, 28), 6))).toBe('2024-02-28T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(utc(2024, 8, 29), 6))).toBe('2024-02-29T00:00:00.000Z');
  });

  it('preserves UTC time of day and milliseconds, and zero months is identity', () => {
    const t = utc(2024, 8, 31, 23, 59, 59, 999);
    expect(subtractUTCMonths(t, 0)).toBe(t);
    expect(subtractUTCMonths(t, 6)).toBe(utc(2024, 2, 29, 23, 59, 59, 999));
  });

  it('chained single-month steps never skip a month when clamped', () => {
    const once = subtractUTCMonths(utc(2024, 3, 31), 1);
    expect(ISO(once)).toBe('2024-02-29T00:00:00.000Z');
    expect(ISO(subtractUTCMonths(once, 1))).toBe('2024-01-29T00:00:00.000Z');
  });

  it('non-finite input yields NaN rather than an epoch date', () => {
    expect(Number.isNaN(subtractUTCMonths(Number.NaN, 6))).toBe(true);
  });
});

describe('timeframeCutoff', () => {
  const rows = make([
    base(utc(2024, 8, 31, 12)), // newest, deliberately not last
    base(utc(2021, 1, 10, 8)),
    base(utc(2023, 8, 31, 12)),
    base(utc(2024, 2, 29, 12)),
  ]);

  it('all is null', () => {
    expect(timeframeCutoff(rows, 'all')).toBeNull();
    expect(timeframeCutoff([], 'all')).toBeNull();
  });

  it('anchors to the newest trip t0 (not the first element, not the clock)', () => {
    expect(timeframeCutoff(rows, '6m')).toBe(utc(2024, 2, 29, 12));
    expect(timeframeCutoff(rows, '1y')).toBe(utc(2023, 8, 31, 12));
  });

  it('uses the newest trip even when the newest date is years in the past', () => {
    const old = make([base(utc(2020, 8, 31, 10)), base(utc(2018, 1, 1))]);
    expect(ISO(timeframeCutoff(old, '6m') as number)).toBe('2020-02-29T10:00:00.000Z');
    expect(ISO(timeframeCutoff(old, '1y') as number)).toBe('2019-08-31T10:00:00.000Z');
  });

  it('empty source or unknown id yields null', () => {
    expect(timeframeCutoff([], '1y')).toBeNull();
    expect(timeframeCutoff([], '6m')).toBeNull();
    expect(timeframeCutoff(rows, '2y' as TimeframeId)).toBeNull();
  });
});

describe('selectTimeframe', () => {
  it('all returns the source unchanged (same reference)', () => {
    const rows = make([base(utc(2024, 8, 31)), base(utc(2020, 1, 1))]);
    expect(selectTimeframe(rows, 'all')).toBe(rows);
    const empty: Trip[] = [];
    expect(selectTimeframe(empty, 'all')).toBe(empty);
  });

  it('unknown ids fall back to the source unchanged', () => {
    const rows = make([base(utc(2024, 8, 31)), base(utc(2020, 1, 1))]);
    expect(selectTimeframe(rows, '2y' as TimeframeId)).toBe(rows);
  });

  it('empty source stays empty for every timeframe', () => {
    for (const id of TIMEFRAME_IDS) expect(selectTimeframe([], id)).toEqual([]);
  });

  it('lower boundary is inclusive at the exact cutoff and excludes 1 ms earlier', () => {
    const newest = utc(2024, 8, 31, 12);
    const cutoff6 = utc(2024, 2, 29, 12);
    const rows = make([
      base(cutoff6 - 1),
      base(cutoff6),
      base(cutoff6 + 1),
      base(newest),
    ]);
    const picked = selectTimeframe(rows, '6m');
    expect(picked.map((t) => t.t0)).toEqual([cutoff6, cutoff6 + 1, newest]);

    const cutoff1y = utc(2023, 8, 31, 12);
    const rows1y = make([base(cutoff1y - 1), base(cutoff1y), base(newest)]);
    expect(selectTimeframe(rows1y, '1y').map((t) => t.t0)).toEqual([cutoff1y, newest]);
  });

  it('anchors the filter to the newest trip and preserves source order', () => {
    const rows = make([
      base(utc(2024, 3, 1)), // inside 6m
      base(utc(2020, 5, 5)), // outside 1y
      base(utc(2024, 8, 31, 12)), // newest
      base(utc(2023, 9, 1)), // inside 1y, outside 6m
    ]);
    expect(selectTimeframe(rows, '6m').map((t) => t.t0)).toEqual([utc(2024, 3, 1), utc(2024, 8, 31, 12)]);
    expect(selectTimeframe(rows, '1y').map((t) => t.t0)).toEqual([utc(2024, 3, 1), utc(2024, 8, 31, 12), utc(2023, 9, 1)]);
  });

  it('never returns empty for a non-empty source: the newest trip is always included', () => {
    const tiny = make([base(utc(2001, 1, 1))]);
    for (const id of TIMEFRAME_IDS) {
      const picked = selectTimeframe(tiny, id);
      expect(picked.length).toBeGreaterThan(0);
      expect(picked.map((t) => t.t0)).toContain(utc(2001, 1, 1));
    }

    // A single old trip whose date is far from every other trip still survives, as does
    // a source whose trips all share one timestamp.
    const sparse = make([base(utc(1999, 12, 31)), base(utc(2001, 1, 1)), base(utc(1995, 6, 1))]);
    for (const id of TIMEFRAME_IDS) {
      const picked = selectTimeframe(sparse, id);
      expect(picked.length).toBeGreaterThan(0);
      expect(picked.map((t) => t.t0)).toContain(utc(2001, 1, 1));
    }

    const same = make([base(utc(2024, 6, 1, 9)), base(utc(2024, 6, 1, 9))]);
    for (const id of TIMEFRAME_IDS) expect(selectTimeframe(same, id)).toHaveLength(2);
  });

  it('keeps every trip when the whole export sits inside the range', () => {
    const rows = make([base(utc(2024, 7, 1)), base(utc(2024, 8, 1)), base(utc(2024, 8, 31))]);
    const picked6 = selectTimeframe(rows, '6m');
    const picked1y = selectTimeframe(rows, '1y');
    expect(picked6).toHaveLength(3);
    expect(picked1y).toHaveLength(3);
    expect(picked6.map((t) => t.t0)).toEqual(rows.map((t) => t.t0));
    expect(picked1y.map((t) => t.t0)).toEqual(rows.map((t) => t.t0));
    expect(picked6).toEqual(derive(rows));
  });

  it('recomputes fareRank within the selected subset (and per currency)', () => {
    // Six MYR fares 10..60: the 6m window keeps the newest three (40, 50, 60).
    const rows = make([
      base(utc(2024, 1, 1), { fare: 10 }),
      base(utc(2024, 2, 1), { fare: 20 }),
      base(utc(2024, 2, 15), { fare: 30 }),
      base(utc(2024, 4, 1), { fare: 40 }),
      base(utc(2024, 5, 1), { fare: 50 }),
      base(utc(2024, 8, 31), { fare: 60 }),
    ]);
    expect(rows.map((t) => t.fareRank)).toEqual([0.5 / 6, 1.5 / 6, 2.5 / 6, 3.5 / 6, 4.5 / 6, 5.5 / 6]);

    const picked = selectTimeframe(rows, '6m');
    expect(picked.map((t) => t.fare)).toEqual([40, 50, 60]);
    expect(picked.map((t) => t.fareRank)).toEqual([0.5 / 3, 1.5 / 3, 2.5 / 3]);

    // Recomputing must not mutate the full source array.
    expect(rows.map((t) => t.fareRank)).toEqual([0.5 / 6, 1.5 / 6, 2.5 / 6, 3.5 / 6, 4.5 / 6, 5.5 / 6]);
  });

  it('fareRank stays within each currency inside the subset', () => {
    const rows = make([
      base(utc(2024, 1, 1), { fare: 100, currency: 'USD' }),
      base(utc(2024, 7, 1), { fare: 20, currency: 'MYR' }),
      base(utc(2024, 7, 2), { fare: 10, currency: 'MYR' }),
      base(utc(2024, 7, 3), { fare: 5, currency: 'USD' }),
      base(utc(2024, 8, 31), { fare: 30, currency: 'MYR' }),
    ]);
    const picked = selectTimeframe(rows, '6m');
    expect(picked.map((t) => t.fare)).toEqual([20, 10, 5, 30]);
    // MYR subset is {20, 10, 30}: 20 → (1 + .5)/3, 10 → 0.5/3, 30 → 2.5/3; USD subset is alone → 0.5.
    expect(picked.map((t) => t.fareRank)).toEqual([1.5 / 3, 0.5 / 3, 0.5, 2.5 / 3]);
  });

  it('recomputes every derived channel on the subset', () => {
    const rows = make([
      base(utc(2023, 1, 2, 23), { km: 4, currency: 'EUR' }),
      base(utc(2024, 8, 30, 6, 30), { km: 12, t1: utc(2024, 8, 30, 7, 0) }),
      base(utc(2024, 8, 31, 18, 15), { km: 8, t1: null }),
    ]);
    const subset = rows.filter((t) => t.t0 >= utc(2024, 2, 29, 18, 15));
    const picked = selectTimeframe(rows, '6m');
    expect(picked).toEqual(derive(subset));
    expect(picked[0]).not.toBe(rows[1]);
    expect(picked[0].hour).toBe(6);
    expect(picked[0].weekday).toBe(4); // 30 Aug 2024 is a Friday
    expect(picked[0].month).toBe(8);
    expect(picked[0].minutes).toBe(30);
    expect(picked[0].speedKmh).toBeCloseTo(24, 10);
  });

  it('is deterministic across calls and leaves the source untouched', () => {
    const rows = make([base(utc(2024, 1, 1)), base(utc(2024, 8, 1)), base(utc(2024, 8, 31))]);
    const snapshot = JSON.parse(JSON.stringify(rows));
    const a = selectTimeframe(rows, '1y');
    const b = selectTimeframe(rows, '1y');
    expect(a).toBe(b); // memoised per source array + range so programme/scene caches stay warm
    expect(a).toEqual(b);
    expect(a.map((t) => t.t0)).toEqual(b.map((t) => t.t0));
    expect(rows).toEqual(snapshot);
    expect(rows).toHaveLength(3);
    expect(selectTimeframe(rows, 'all')).toBe(rows);
  });
});

describe('timeframe boundary against real calendar clamping', () => {
  it('6m from 31 Aug 2024 lands on 29 Feb 2024 12:00 UTC', () => {
    const newest = utc(2024, 8, 31, 12);
    const cutoff = timeframeCutoff(make([base(newest)]), '6m') as number;
    expect(ISO(cutoff)).toBe('2024-02-29T12:00:00.000Z');

    const rows = make([
      base(utc(2024, 2, 28, 23, 59, 59, 999)), // out
      base(utc(2024, 2, 29, 11, 59, 59, 999)), // out
      base(utc(2024, 2, 29, 12)), // in (exact boundary)
      base(newest),
    ]);
    const picked = selectTimeframe(rows, '6m');
    expect(picked.map((t) => ISO(t.t0))).toEqual(['2024-02-29T12:00:00.000Z', '2024-08-31T12:00:00.000Z']);
  });

  it('6m from 31 Aug 2023 lands on 28 Feb 2023 12:00 UTC', () => {
    const newest = utc(2023, 8, 31, 12);
    const rows = make([
      base(utc(2023, 2, 28, 11)), // out
      base(utc(2023, 2, 28, 12)), // in (exact boundary)
      base(newest),
    ]);
    const picked = selectTimeframe(rows, '6m');
    expect(picked.map((t) => ISO(t.t0))).toEqual(['2023-02-28T12:00:00.000Z', '2023-08-31T12:00:00.000Z']);
  });

  it('1y from 29 Feb 2024 lands on 28 Feb 2023', () => {
    const newest = utc(2024, 2, 29, 8, 30);
    const rows = make([
      base(utc(2023, 2, 28, 8, 29, 59, 999)), // out
      base(utc(2023, 2, 28, 8, 30)), // in
      base(newest),
    ]);
    const picked = selectTimeframe(rows, '1y');
    expect(picked.map((t) => ISO(t.t0))).toEqual(['2023-02-28T08:30:00.000Z', '2024-02-29T08:30:00.000Z']);
  });
});
