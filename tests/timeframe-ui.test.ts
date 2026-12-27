import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COPY, CHIP_NAMES } from '../src/ui/copy';
import { moreHtml, timeframeInsight, timeframeSummary, type SheetContext } from '../src/ui/sheet';
import { storyInsight } from '../src/data/insights';
import { TIMEFRAME_IDS, selectTimeframe, type TimeframeId } from '../src/data/timeframe';
import { createInitialState, type AppState } from '../src/app/store';
import type { Trip } from '../src/data/types';

const read = (path: string): string => readFileSync(path, 'utf8');

const utc = (y: number, m: number, d: number, h = 0, min = 0): number => Date.UTC(y, m - 1, d, h, min);

function trip(t0: number, over: Partial<Trip> = {}): Trip {
  return {
    t0, t1: t0 + 20 * 60_000,
    lat0: 3.1466, lng0: 101.695, lat1: 3.162, lng1: 101.712,
    km: 10.3, fare: 11.2, currency: 'MYR',
    provider: 'uber', product: 'UberX', city: 'Kuala Lumpur', status: 'completed', cancelled: false,
    hour: 8, weekday: 3, month: 1, minutes: 20, speedKmh: 30, bearing: 45, fareRank: 0.5,
    ...over,
  };
}

/** Four rides spread across three years anchored to the newest (2024.08.31 12:00 UTC). */
function fixture(): Trip[] {
  return [
    trip(utc(2024, 8, 31, 12), { km: 25, fare: 30 }),
    trip(utc(2023, 1, 15, 10), { km: 5, fare: 10 }),
    trip(utc(2024, 3, 10, 9), { km: 12, fare: 20 }),
    trip(utc(2023, 10, 5, 18), { km: 8, fare: 15 }),
  ];
}

function stateFor(id: TimeframeId, all: Trip[] = fixture()): AppState {
  const active = selectTimeframe(all, id) as Trip[];
  return {
    ...createInitialState(),
    phase: 'piece',
    trips: active,
    allTrips: all,
    timeframe: id,
    presetId: 'roads',
    cutoff: active.length ? Math.max(...active.map((t) => t.t0)) : 0,
  };
}

function context(state: AppState): SheetContext {
  return { state, reduced: false, tiltState: 'off', videoOk: true, storySec: 10, imageRatio: '4:5' };
}

describe('COPY.timeframe', () => {
  it('carries the label, note, full option labels and compact visible labels', () => {
    expect(COPY.timeframe.label).toBe('Timeframe');
    expect(COPY.timeframe.note).toBe('Last 12 and 6 months count back from your latest ride.');
    expect(COPY.timeframe.options).toEqual({ all: 'All time', '1y': 'Last 12 months', '6m': 'Last 6 months' });
    expect(COPY.timeframe.compact).toEqual({ all: 'All time', '1y': '12 months', '6m': '6 months' });
    for (const id of TIMEFRAME_IDS) expect(COPY.timeframe.options[id].toLowerCase()).toContain(COPY.timeframe.compact[id].toLowerCase());
  });

  it('formats the summary template for partial and full sets', () => {
    expect(COPY.timeframe.summary(2, 4, '2024.03', '2024.08')).toBe('2 of 4 rides · 2024.03 – 2024.08');
    expect(COPY.timeframe.summary(4, 4, '2023.01', '2024.08')).toBe('4 rides · 2023.01 – 2024.08');
    expect(COPY.timeframe.summary(1, 1, '2024.08', '2024.08')).toBe('1 ride · 2024.08 – 2024.08');
    expect(COPY.timeframe.summary(0, 4, '2024.03', '2024.08')).toBe('0 of 4 rides · 2024.03 – 2024.08');
  });

  it('formats the insight line as view label plus story text', () => {
    expect(COPY.timeframe.insight('ROOTS', 'LONGEST UBER RIDE · 25.0 KM')).toBe('ROOTS · LONGEST UBER RIDE · 25.0 KM');
  });

  it('never uses an em dash in the timeframe copy or rendered lines', () => {
    const rendered = JSON.stringify(COPY.timeframe) + [
      COPY.timeframe.summary(2, 4, '2024.03', '2024.08'),
      COPY.timeframe.insight('ROOTS', 'LONGEST UBER RIDE'),
      timeframeSummary(stateFor('all')),
      timeframeInsight(stateFor('all')),
    ].join('\n');
    expect(rendered).not.toContain('\u2014');
    expect(rendered).not.toContain('—');
  });
});

describe('timeframe summary', () => {
  it('shows N rides for all time and n of N for a filtered range, with UTC months', () => {
    expect(timeframeSummary(stateFor('all'))).toBe('4 rides · 2023.01 – 2024.08');
    expect(timeframeSummary(stateFor('1y'))).toBe('3 of 4 rides · 2023.10 – 2024.08');
    expect(timeframeSummary(stateFor('6m'))).toBe('2 of 4 rides · 2024.03 – 2024.08');
  });

  it('uses the active trips for the month span and allTrips for the total', () => {
    const state = { ...stateFor('6m'), trips: [trip(utc(2024, 8, 1, 0, 30)), trip(utc(2024, 8, 31, 23, 30))] };
    expect(timeframeSummary(state)).toBe('2 of 4 rides · 2024.08 – 2024.08');
  });

  it('formats UTC months even when local time is already in the next month', () => {
    const state = { ...stateFor('all'), trips: [trip(utc(2024, 8, 31, 23, 30))], allTrips: [trip(utc(2024, 8, 31, 23, 30))] };
    expect(timeframeSummary(state)).toBe('1 ride · 2024.08 – 2024.08');
  });

  it('handles empty trips gracefully and falls back to active length when allTrips is missing', () => {
    const empty = { ...stateFor('all', []), trips: [], allTrips: [] };
    expect(timeframeSummary(empty)).toBe(COPY.timeframe.empty);
    expect(timeframeSummary({ ...empty, allTrips: fixture() })).toBe(COPY.timeframe.empty);
    const onlyActive = { ...empty, trips: [trip(utc(2024, 8, 31, 12))], allTrips: [] };
    expect(timeframeSummary(onlyActive)).toBe('1 ride · 2024.08 – 2024.08');
    expect(timeframeInsight(empty)).toBe('');
  });
});

describe('timeframe insight', () => {
  it('prefixes the active view label and storyInsight for the active trips', () => {
    const state = stateFor('6m');
    expect(timeframeInsight(state)).toBe(`${CHIP_NAMES.roads} · ${storyInsight('roads', state.trips)}`);
    expect(timeframeInsight(state)).toContain('ROOTS · ');
    expect(timeframeInsight(state)).toContain('25.0 KM');
  });

  it('follows the active view across every preset id', () => {
    for (const presetId of ['roads', 'city', 'compass', 'clock', 'odo', 'receipt'] as const) {
      const state = { ...stateFor('all'), presetId };
      const text = storyInsight(presetId, state.trips);
      expect(timeframeInsight(state)).toBe(`${CHIP_NAMES[presetId]} · ${text}`);
      expect(timeframeInsight(state).length).toBeGreaterThan(CHIP_NAMES[presetId].length);
    }
  });

  it('updates with the filtered subset rather than the full export', () => {
    const all = fixture();
    const six = { ...stateFor('6m', all), presetId: 'roads' as const };
    expect(timeframeInsight(six)).toBe(`ROOTS · ${storyInsight('roads', selectTimeframe(all, '6m') as Trip[])}`);
  });
});

describe('More sheet timeframe markup', () => {
  it('sits at the top, before Share and export, with the note and summary/insight lines', () => {
    const html = moreHtml(context(stateFor('all')));
    const tfIdx = html.indexOf('id="timeframe-all"');
    const shareIdx = html.indexOf(`aria-label="${COPY.sheet.shareExport}"`);
    expect(tfIdx).toBeGreaterThan(html.indexOf('id="sheet-title"'));
    expect(shareIdx).toBeGreaterThan(tfIdx);
    expect(html).toContain(COPY.timeframe.label);
    expect(html).toContain(COPY.timeframe.note);
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-labelledby="timeframe-label"');
    expect(html).toContain('aria-describedby="timeframe-note timeframe-summary timeframe-insight"');
    expect(html).not.toContain(`<section class="sheet-section" aria-label="${COPY.timeframe.label}">`);
    expect(html).toContain('id="timeframe-summary" role="status" aria-live="polite"');
    expect(html).toContain('4 rides · 2023.01 – 2024.08');
    expect(html).toContain(`ROOTS · ${storyInsight('roads', stateFor('all').trips)}`);
    expect(html).not.toContain('\u2014');
  });

  it('renders three segment radios with stable ids, data attributes, full aria labels and roving tabindex', () => {
    for (const current of TIMEFRAME_IDS) {
      const html = moreHtml(context(stateFor(current)));
      const section = html.slice(html.indexOf('id="timeframe-label"'), html.indexOf(`aria-label="${COPY.sheet.shareExport}"`));
      expect(section.match(/role="radio"/g)).toHaveLength(3);
      for (const id of TIMEFRAME_IDS) {
        const on = id === current;
        const tag = section.match(new RegExp(`<button[^>]*id="timeframe-${id}"[^>]*>`))?.[0] ?? '';
        expect(tag).toContain('type="button"');
        expect(tag).toContain('role="radio"');
        expect(tag).toContain(`data-timeframe="${id}"`);
        expect(tag).toContain(`aria-label="${COPY.timeframe.options[id]}"`);
        expect(tag).toContain(`aria-checked="${on ? 'true' : 'false'}"`);
        expect(tag).toContain(`tabindex="${on ? '0' : '-1'}"`);
        expect(tag.includes('is-on')).toBe(on);
        expect(section).toContain(`>${COPY.timeframe.compact[id]}</button>`);
      }
    }
  });

  it('shows filtered counts and insight when the timeframe is not all', () => {
    const html = moreHtml(context(stateFor('6m')));
    expect(html).toContain('2 of 4 rides · 2024.03 – 2024.08');
    expect(html).not.toContain('4 rides · 2023.01');
  });

  it('renders empty state gracefully when no trips are loaded', () => {
    const html = moreHtml(context({ ...stateFor('all', []), trips: [], allTrips: [] }));
    expect(html).toContain(COPY.timeframe.empty);
    expect(html).toMatch(/id="timeframe-insight" hidden>/);
    expect(html).toContain('id="timeframe-all"');
  });

  it('escapes trip-derived insight text before inserting it into the sheet markup', () => {
    const all = [trip(utc(2024, 8, 31, 12), { city: '<img src=/x onerror=alert(1)>', product: '<a href=//evil>X</a>' })];
    const html = moreHtml(context(stateFor('all', all)));
    expect(html).toContain('id="timeframe-insight"');
    expect(html.toLowerCase()).not.toContain('<img src=/x');
    expect(html.toLowerCase()).not.toContain('<a href=//evil');
    expect(html).toContain('&lt;');
  });

  it('shows the fallback explanation inside the sheet when provided', () => {
    const fallback = COPY.timeframe.fallback('ROOTS', 'FIELD LOG');
    const html = moreHtml({ ...context(stateFor('6m')), fallbackNotice: fallback });
    expect(html).toContain('id="timeframe-fallback"');
    expect(html).toContain(fallback);
    expect(html).toContain('aria-describedby="timeframe-note timeframe-summary timeframe-insight timeframe-fallback"');
  });
});

describe('timeframe wiring in sheet.ts', () => {
  it('requires onTimeframe on SheetHandlers and calls it from click selection only after id validation', () => {
    const sheet = read('src/ui/sheet.ts');
    expect(sheet).toContain('onTimeframe(id: TimeframeId): void;');
    expect(sheet).toContain("target.closest<HTMLButtonElement>('[data-timeframe]')");
    expect(sheet).toContain('if (timeframeBtn.disabled) return;');
    expect(sheet).toContain('if (!isTimeframeId(id)) return;');
    expect(sheet).toContain('h.onTimeframe(id);');
    expect(sheet).not.toContain("dispatch({ type: 'SET_TIMEFRAME'");
  });

  it('disables timeframe radios while a video export is busy and never paints unaccepted state', () => {
    const sheet = read('src/ui/sheet.ts');
    expect(sheet).not.toContain('Reflect the choice immediately');
    expect(sheet).toMatch(/for \(const btn of plate\.querySelectorAll<HTMLButtonElement>\('\[data-timeframe\]'\)\) \{\s*if \(videoBusy\) btn\.setAttribute\('disabled', ''\);\s*else btn\.removeAttribute\('disabled'\);/);
    expect(sheet).toContain('aria-live="polite" aria-atomic="true"');
  });

  it('keeps stable button ids so refresh can restore focus, and reuses the radiogroup arrow handler', () => {
    const sheet = read('src/ui/sheet.ts');
    expect(sheet).toContain('id="timeframe-${id}"');
    expect(sheet).toContain('data-timeframe="${id}"');
    expect(sheet).toContain("closest<HTMLButtonElement>('[role=\"radio\"]')");
    expect(sheet).toContain("closest('[role=\"radiogroup\"]')");
    expect(sheet).toContain("const again = focusId ? plate.querySelector<HTMLElement>(`[id=\"${focusId}\"]`) : null;");
  });

  it('gives the timeframe group 44px touch targets and full-width segment styling', () => {
    const css = read('src/styles/ui.css');
    expect(css).toContain('.sheet-tf-row{');
    expect(css).toContain('.sheet-tf-group{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%;');
    expect(css).toMatch(/\.sheet-dur\{[^}]*min-height:44px;/);
    expect(css).toContain('.sheet-tf-group .sheet-dur{min-width:0;');
  });
});
