/** Dedicated module worker: unzip + parse + normalise off the main thread. No network access. */
import { loadTrips } from './index';
import { LoadError } from './types';

interface UploadRequest { id: number; bytes: ArrayBuffer; fileName: string }
type UploadResponse =
  | { id: number; ok: true; result: ReturnType<typeof loadTrips> }
  | { id: number; ok: false; kind: string };

const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<UploadRequest>) => void) | null;
  postMessage: (msg: UploadResponse) => void;
};

scope.onmessage = (ev: MessageEvent<UploadRequest>) => {
  const { id, bytes, fileName } = ev.data;
  try {
    const result = loadTrips(new Uint8Array(bytes), fileName);
    scope.postMessage({ id, ok: true, result });
  } catch (err) {
    const kind = err instanceof LoadError ? err.kind : 'unreadable';
    scope.postMessage({ id, ok: false, kind });
  }
};
