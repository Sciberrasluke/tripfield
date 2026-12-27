import type { Trip } from '../data/types';
import type { CamState } from '../render/camera';
import type { PresetId } from '../render/types';

export class ShareError extends Error {
  constructor(message = 'Invalid share payload') {
    super(message);
    this.name = 'ShareError';
  }
}

/** Everything a share link restores; trips carry no city (stripped by the codec). */
export interface SharedState {
  trips: Trip[];
  presetId: PresetId;
  seed: number;
  camera: CamState;
  cutoff: number;
}

/** Maximum decompressed trip payload accepted from a link (a valid payload is well under 1 MB). */
export const MAX_SHARE_PLAIN_BYTES = 2 * 1024 * 1024;
