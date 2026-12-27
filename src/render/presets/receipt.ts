import { formatReadout } from '../preset';
import { layoutReceipt } from '../receipt';
import { RECEIPT_H, RECEIPT_LINE_H, RECEIPT_PAD } from '../receiptCard';
import type { Hit, PresetDef } from '../types';

const LEGEND = 'one line = one specimen record · printed in time order';

export const receipt: PresetDef = {
  id: 'receipt',
  name: 'trips.fieldlog',
  legend: LEGEND,
  aggregate: false,
  voice: 'receipt',
  readout: formatReadout,
  build(trips, cutoff) {
    const layout = layoutReceipt(trips, cutoff);
    const hits: Hit[] = layout.blocks.map((block) => {
      // Match the printed card exactly: 64 px top padding, 44 px line height on a 1024x2048
      // canvas mapped to the [-1,1] world quad, so hit quads/underlines sit on the drawn rows.
      const top = 1 - (2 * (RECEIPT_PAD + block.line1Index * RECEIPT_LINE_H)) / RECEIPT_H;
      const bottom = 1 - (2 * (RECEIPT_PAD + (block.line2Index + 1) * RECEIPT_LINE_H)) / RECEIPT_H;
      return {
        key: block.tripIndex,
        t: block.trip.t0,
        a: [-1, top, 0],
        b: [1, bottom, 0],
        row: { x0: -0.5, x1: 0.5, y0: top, y1: bottom },
        tripIndex: block.tripIndex,
        text: block.line1,
      };
    });
    return {
      text: { lines: layout.lines },
      bounds: { min: [-1, -1, 0], max: [1, 1, 0] },
      camera: { azimuthDeg: 0, polarDeg: 0, distanceMul: 2.6 },
      aggregate: false,
      hits,
    };
  },
};
