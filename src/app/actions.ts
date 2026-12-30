/**
 * TRIPFIELD application controller (documented closure-controller exception; plan §2/M5.0).
 * Wires boot/rail/sheet/readout/notice, store subscriptions and sync, sweeps (first light/replay),
 * pointer/hover/pin/tilt/drift field response, history-backed sheets, audio toggle/replay/scrub
 * pass-bys + reactive frame handler, adaptive quality, context-lost/error boundaries, share/export.
 * Pure logic belongs in helpers (scene.ts, render/*, share/*, audio/*); keep
 * module boundaries (AGENTS.md). Look here for "what happens when the visitor does X".
 */
import type { ReactiveLevels } from '../audio/engine';
import { isTimeframeId, type TimeframeId } from '../data/timeframe';
import { storyInsight } from '../data/insights';
import { buildComposedEvents, LazyAudioEngine, preloadAudioRuntime } from '../audio/lazy';
import type { AudioEvent } from '../audio/schedule';
import { MAX_FILE_BYTES } from '../data/limits';
import { availabilityFromSummary, summarise, type Availability } from '../data/summary';
import { LoadError, type LoadErrorKind, type LoadResult, type Trip } from '../data/types';
import type { CamState, ScreenPoint } from '../render/camera';
import { ACT_MS, actLabel, actMsForPoints, actRef, cinematics, CROSS_MS, CROSS_PRE_MS, cycleAt, styleForAct, type ArtStyle, type CycleFrame } from '../render/cycle';
import { artMetaAt, artMetaCount } from '../render/artRegistry';
import { buildArtSceneNow, loadArtBuilders } from '../render/artRuntime';
import { unifiedWorks, type Programme } from '../render/programme';
import { attachControls } from '../render/controls';
import { FieldRenderer, type StyleInput } from '../render/engine';
import { hitMetrics, pickHit, resolveFocus } from '../render/focus';
import type { StoryExportPhase, StoryExportResult, StoryOverlay, StorySegment } from '../render/exportVideo';
import { STORY_SEC, storyVideoReady, type StoryDuration } from '../render/storyConfig';
import { DEFAULT_IMAGE_RATIO, type ImageRatio } from '../render/imageConfig';
import { drawOverlay, type ActiveMark } from '../render/overlay';
import { PRESETS } from '../render/presetCatalog';
import { createQualityController } from '../render/quality';
import { easeInOutCubic } from '../render/replay';
import { smoothShift, shiftSettled, type Shift } from '../render/response';
import { createTilt, type TiltSession, type TiltState } from '../render/tilt';
import type { Hit, PresetId, PresetScene, Vec3 } from '../render/types';
import type { SharedState } from '../share/types';
import { CHIP_NAMES, COPY } from '../ui/copy';
import { createBoot } from '../ui/boot';
import { createRail } from '../ui/rail';
import { createArtNav } from '../ui/artnav';
import { createReadout } from '../ui/readout';
import { createSheet } from '../ui/sheet';
import { createNotice, datasetNotice } from '../ui/notice';
import { createStore, type AppState, type SheetName } from './store';
import { aggregateRevealDue, cameraOf, crossesTrip, depthFor, parallaxModeFor, programmeForTrips, sceneFor, storySegmentsFor } from './scene';

const clean = (v: number): number => (v === 0 ? 0 : v);

/** Failsafe preflight: never let a missing WebGL context crash the boot screen. */
function supportsWebGL(): boolean {
  try {
    if (typeof window === 'undefined' || !('WebGLRenderingContext' in window)) return false;
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Minimal boot with an explicit error when the artwork cannot start at all. */
function showFatalBoot(app: HTMLElement, kind: 'webgl'): void {
  const boot = createBoot(app, { onChoose: () => undefined, onFile: () => undefined });
  boot.setError(kind);
  boot.setDisabled(true);
  app.dataset.phase = 'error';
}

/**
 * M4.6: boot + piece DOM, engine, controls, field response, sweeps and history.
 * Shared-link hashes decode in a lazy chunk (fflate + codec stay out of the landing bundle);
 * ordinary visits start synchronously.
 */
export function startApp(app: HTMLElement): void {
  if (!supportsWebGL()) { showFatalBoot(app, 'webgl'); return; }
  const initialHash = typeof location !== 'undefined' ? location.hash : '';
  const hasShareHash = /(?:^#|&)d=/.test(initialHash);
  if (!hasShareHash) { startAppWith(app, null, false); return; }
  void import('../share/url').then(({ decodeHash }) => {
    let shared: SharedState | null = null;
    try { shared = decodeHash(initialHash); } catch { shared = null; }
    startAppWith(app, shared, !shared);
  }).catch(() => { startAppWith(app, null, true); });
}

function startAppWith(app: HTMLElement, shared: SharedState | null, sharedDamaged: boolean): void {
  // Warm the small audio chunk in the background so the first SOUND click makes no network request.
  // The larger geometry chunk is only fetched when a visitor loads an export / random sample.
  void preloadAudioRuntime().catch(() => undefined);
  const seed = shared ? shared.seed : (typeof Math.random === 'function' ? Math.floor(Math.random() * 0x100000000) : 1) >>> 0;
  const store = createStore(seed);
  let uiOpen = false;
  let prevState: AppState | null = null;
  let rejectedRows = 0;
  let randomSource = false;
  let assumedMiles = false;
  let distanceEstimated = false;
  let fallbackNotice = '';
  const audio = new LazyAudioEngine(seed);
  let soundRequest = 0;
  let audioAttached = false;
  let audioAppendTimer = 0;
  let audioReactive: ReactiveLevels = { level: 0, bass: 0, high: 0 };
  // Endless procedural loop state (see src/render/cycle.ts + arttypes.ts)
  let cycleActive = false;
  let cycleElapsed = 0;
  let cycleFrame: CycleFrame = cycleAt(0, 0, 1, 1, seed);
  let cycleStyle: ArtStyle = styleForAct(0, seed);
  let cycleArtIndex = 0;
  let cycleAct = 0;
  // Pacing follows the export: data-rich files earn longer acts, small files move faster.
  let actMs = ACT_MS;
  let actSec = ACT_MS / 1000;
  let buildMs = Math.round((ACT_MS - CROSS_PRE_MS) * 0.92);
  let buildElapsed = buildMs;
  let cycleIncomingAct = -1;
  let cycleIncomingFailedAct = -1;
  let cycleResetPending = false;
  let prebuildTimer = 0;
  let prebuildAct = -1;
  let pendingIncoming: { act: number; presetId: PresetId; tripsRef: Trip[]; scene: PresetScene; style: ArtStyle } | null = null;
  let cycleLabel = '';
  let sceneArtIndex = 0;
  // Personalised programme: derived once from the export (memoised per trips array in scene.ts so
  // the store's presetCamera and this controller share the same programme), used for every act.
  function programmeFor(s: AppState): Programme | null {
    if (!s.trips.length) return null;
    return programmeForTrips(s.trips);
  }
  let currentPresetId: PresetId = 'roads';
  function worksFor(s: AppState) {
    const p = programmeFor(s);
    if (!p) return undefined;
    if (s.presetId === 'receipt') return p.chapters.receipt.works;
    const av = getMeta(s.trips).available as Partial<Record<PresetId, boolean>>;
    return unifiedWorks(p, s.seed, av);
  }
  function refFor(s: AppState, act: number) {
    const works = worksFor(s);
    return works ? actRef(act, works.length, s.seed, works) : actRef(act, artMetaCount(s.presetId), s.seed);
  }
  function firstStyleFor(s: AppState): ArtStyle {
    const works = worksFor(s);
    return works ? refFor(s, 0).style : styleForAct(0, s.seed);
  }

  // Endless audio stream: chunks of 4 acts overlap their ambient beds so the score never restarts.
  const STREAM_ACTS = 4;
  let streamNextAct = 0;
  let streamEndSec = 0;
  // Audio-reactive envelopes: onset/beat detection drives style flips and hard visual pulses.
  let reactPrev = { level: 0, bass: 0, high: 0 };
  let beatPulse = 0;
  let lastBeatAt = -1e9;
  let beatCount = 0;
  let lastBeatStyleAt = -1e9;
  // Cinematic autopilot camera (idle focus flights) — visitor camera control always wins.
  const AUTOPILOT_IDLE_MS = 2600;
  let lastCameraControl = 0;
  let cineOwned = false;
  let cineResuming = false;
  let cineMix = 0;
  let cineHasTarget = false;
  let cineTarget: Vec3 = [0, 0, 0];
  let cineGoal: Vec3 = [0, 0, 0];
  let cinePoints: Vec3[] = [];
  let cineSeed = 1;
  type CamMove = 'track' | 'orbit' | 'pan' | 'tilt' | 'roll' | 'dolly' | 'truck' | 'pedestal' | 'crane';
  interface CamShot { kind: CamMove; start: number; dur: number; dir: number; dir2: number; amp: number }
  let camMoveKey = '';
  let camMoveTime = 0;
  let camSchedule: CamShot[] = [];
  let camNextRetarget = 0;
  let cineVel: Vec3 = [0, 0, 0];

  // ---- piece shell (the canvas is created once and never torn down) ----
  const piece = document.createElement('section');
  piece.id = 'piece';
  piece.hidden = true;
  piece.setAttribute('aria-label', COPY.aria.artwork);
  piece.innerHTML = `<canvas id="gl" tabindex="0" role="application" aria-roledescription="interactive artwork" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Enter Home + -" aria-label="${COPY.canvasAria} ${COPY.hints.spatial} · ${COPY.hints.keyboard}"></canvas>
    <canvas id="overlay" aria-hidden="true"></canvas>
    <div class="vignette" aria-hidden="true"></div>
    <div class="grain" aria-hidden="true"></div>
    <div id="audio-veil" aria-hidden="true"></div>
    <div class="art-tex" aria-hidden="true"></div>
    <div class="brackets" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
`;
  app.append(piece);
  const glCanvas = piece.querySelector<HTMLCanvasElement>('#gl')!;
  const overlay = piece.querySelector<HTMLCanvasElement>('#overlay')!;
  const overlayCtx = overlay.getContext('2d');
  const audioVeil = piece.querySelector<HTMLElement>('#audio-veil')!;
  let engine: FieldRenderer;
  try {
    engine = new FieldRenderer(glCanvas);
  } catch {
    showFatalBoot(app, 'webgl');
    return;
  }
  let contextLost = false;
  let contextSnapshot: {
    trips: Trip[]; allTrips: Trip[]; timeframe: TimeframeId; presetId: PresetId;
    camera: CamState; cutoff: number; restorePreset: PresetId | null;
  } | null = null;
  glCanvas.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault();
    contextLost = true;
    const cur = store.get();
    if (cur.phase === 'piece' && cur.trips.length > 0) {
      // FAILED clears trip memory, so keep the full export and active range aside for restore.
      contextSnapshot = {
        trips: cur.trips, allTrips: cur.allTrips, timeframe: cur.timeframe, presetId: cur.presetId,
        camera: cur.camera, cutoff: cur.cutoff, restorePreset: cur.restorePreset,
      };
    }
    store.dispatch({ type: 'FAILED', kind: 'webgl' });
  });
  glCanvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    const cur = store.get();
    const snap = contextSnapshot;
    if (cur.phase === 'error' && cur.errorKind === 'webgl' && ((snap && snap.trips.length > 0) || cur.trips.length > 0)) {
      // Context came back: re-enter the same piece with the same full export and timeframe
      // instead of leaving the visitor stranded or silently dropping the older rides.
      const src = snap ?? {
        trips: cur.trips, allTrips: cur.allTrips, timeframe: cur.timeframe, presetId: cur.presetId,
        camera: cur.camera, cutoff: cur.cutoff, restorePreset: cur.restorePreset,
      };
      contextSnapshot = null;
      store.dispatch({
        type: 'RESTORE', trips: src.trips, allTrips: src.allTrips, timeframe: src.timeframe,
        presetId: src.presetId, camera: src.camera, cutoff: src.cutoff, restorePreset: src.restorePreset,
      });
      const now = store.get();
      if (now.phase === 'piece' && now.trips.length > 0) {
        // sync() -> enterPiece() -> beginCycle() has already rebuilt the programme's act-0 scene
        // when the displayed one differed. Only build here if nothing usable is on the renderer
        // (e.g. reduced motion skips beginCycle), and use the same act-0 work the controller
        // displays — never a hard-coded canonical art index 0, which would overwrite the
        // programme work's geometry while label/legend/style/audio follow that work.
        const firstRef = refFor(now, 0);
        if (!currentScene || sceneArtIndex !== firstRef.artTypeIndex) {
          if (!safeBuildScene(now, now.cutoff, firstRef.artTypeIndex)) { engine.requestRender(); return; }
        }
        engine.setCamera(now.camera);
        engine.setLed(now.led);
      }
    }
    engine.requestRender();
  });
  const quality = createQualityController({
    initial: Math.min(typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1,
      typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 1.5 : 2),
    apply: (scale) => {
      engine.setPixelRatio(scale);
      // Phase-1 post ladder: drop bloom first on weak GPUs (30 fps floor).
      engine.setPostQuality(scale >= 1.5 ? 3 : scale >= 1 ? 2 : scale >= 0.75 ? 1 : 0);
    },
  });
  const readout = createReadout(piece);
  let noticeDismissed = false;
  let baseNotice: string | null = null;
  let extraNotice = '';
  const refreshNotice = (): void => {
    const cur = store.get();
    const hasBase = !!baseNotice && !noticeDismissed;
    const parts = [hasBase ? baseNotice : null, extraNotice].filter(Boolean) as string[];
    // Art-only default toasts the dataset caveat once (10 s countdown) as well as any
    // user-triggered message, so rows skipped / currencies not converted are not hidden behind
    // the interface toggle.
    const sheetOpen = cur.sheet !== null;
    const toast = (!!extraNotice || hasBase) && cur.phase === 'piece' && !uiOpen && !sheetOpen;
    app.classList.toggle('is-toast', toast);
    // The modal sheet sits in the top layer above #notice: do not show (or start the countdown
    // of) a notice that is invisible behind it. sync() calls refreshNotice on sheet close so the
    // message appears then with a fresh countdown.
    if (cur.phase === 'piece' && sheetOpen) { notice.hide(); return; }
    if (cur.phase === 'piece' && !uiOpen && !toast) { notice.hide(); return; }
    const joined = parts.length > 1 ? [parts[0].replace(/\.$/, ''), ...parts.slice(1)].join(' · ') : (parts[0] ?? '');
    notice.show(parts.length ? joined : null, hasBase ? 10 : undefined);
  };
  const notice = createNotice(piece, (auto) => {
    noticeDismissed = true;
    extraNotice = '';
    fallbackNotice = '';
    if (!auto) glCanvas.focus({ preventScroll: true });
    refreshNotice();
    updateVisuals();
    engine.requestRender();
  });
  const showExtraNotice = (text: string): void => {
    extraNotice = text;
    refreshNotice();
  };
  const clearExtraNotice = (): void => {
    if (!extraNotice) return;
    extraNotice = '';
    refreshNotice();
  };

  // ---- app state derived caches ----
  let metaTrips: Trip[] | null = null;
  let meta: { tMin: number; tMax: number; available: Availability } = {
    tMin: 0, tMax: 0,
    available: { roads: false, city: false, compass: false, clock: false, odo: false, receipt: false },
  };
  /** Count populated data fields across trips to size the pacing of each act. */
  function updatePacing(trips: readonly Trip[]): void {
    let points = 0;
    for (const tr of trips) {
      points += 1;
      if (tr.lat0 !== null && tr.lng0 !== null) points += 2;
      if (tr.lat1 !== null && tr.lng1 !== null) points += 2;
      if (tr.km !== null) points += 1;
      if (tr.fare !== null) points += 1;
      if (tr.t1 !== null) points += 1;
    }
    actMs = actMsForPoints(points);
    actSec = actMs / 1000;
    buildMs = Math.round(Math.max(3200, (actMs - CROSS_PRE_MS) * 0.92));
  }

  const getMeta = (trips: Trip[]): { tMin: number; tMax: number; available: Availability } => {
    if (metaTrips === trips) return meta;
    metaTrips = trips;
    const sum = summarise(trips);
    meta = { tMin: sum.tMin, tMax: sum.tMax, available: availabilityFromSummary(sum) };
    return meta;
  };

  let currentScene: PresetScene | null = null;
  let currentCutoff = 0;
  let sceneDefaultCam = { az: 0, pol: 0, dist: 1 };
  let visibleHits: Hit[] = [];
  let visibleMap = new Map<number, Hit>();
  let pinKey: number | null = null;
  let previewKey: number | null = null;
  let keyboardFocus = false;
  let activeHover: { nx: number; ny: number; x: number; y: number } | null = null;
  let gestureActive = false;
  let scanning = { acc: 0, step: 0 };
  let travelHead: { key: number; start: number } | null = null;
  let passive: Shift = { x: 0, y: 0 };
  let lastContact = 0;
  let driftOn = false;
  let reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  engine.setPostReducedMotion(reduced);
  // Tilt is a handheld feature: on devices with a fine hover pointer (desktop) the API exists but
  // can only report unavailable, so start in that state rather than offering a dead control.
  const tiltInsecure = typeof window !== 'undefined' && window.isSecureContext === false;
  let tiltState: TiltState =
    !tiltInsecure &&
    typeof DeviceOrientationEvent === 'function' &&
    !(typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches)
      ? 'off'
      : 'unavailable';
  let overlaySig = '';
  let bootEntered = false;
  let receiptTimer = 0;
  let driftTimer = 0;
  let sheetClosing = false;
  let receiptBuiltCutoff: number | null = null;
  let receiptLastBuild = 0;
  let aggregateTimer = 0;
  let aggregateBuiltCutoff: number | null = null;

  const resetFocus = (): void => {
    pinKey = null;
    previewKey = null;
    keyboardFocus = false;
    scanning = { acc: 0, step: 0 };
  };

  // ---- UI modules (created before handlers run) ----
  const boot = createBoot(app, {
    onChoose: () => boot.input.click(),
    onRandom: () => { void useRandomData(); },
    onHowto: () => openSheet('onboarding'),
    onFile: (f) => { void handleFile(f); },
  });

  let railSpacePx = 140;
  const rail = createRail(app, {
    onPreset: (id) => onPreset(id),
    onSound: () => onSound(),
    onMore: () => openSheet('more'),
    onUiToggle: () => toggleUi(),
    onFullscreen: () => toggleFullscreen(),
    onLayout: () => { readRailSpace(); updateViewInset(); },
  });
  const artNav = createArtNav(app, {
    onPrev: () => stepPreset(-1),
    onNext: () => stepPreset(1),
  });

  let tilt: TiltSession;
  let storySeconds: StoryDuration = STORY_SEC;
  let imageRatio: ImageRatio = DEFAULT_IMAGE_RATIO;
  let hdrOk = false;
  let storyHdr = false;
  let hdrProbed = false;
  let hdrProbeStarted = false;
  const sheet = createSheet(app, {
    getContext: () => ({ state: store.get(), reduced, tiltState, tiltInsecure, videoOk: storyVideoReady(), hdrOk, hdrComplete: hdrProbed, storyHdr, storySec: storySeconds, imageRatio, fallbackNotice }),
    onRequestClose: () => requestCloseSheet(),
    onBack: () => openSheet('more'),
    onTiltEnable: () => { if (!reduced) void tilt.enableFromClick(); },
    onTiltDisable: () => {
      tilt.disable();
      passive = { x: 0, y: 0 };
      engine.setPassiveShift(0, 0);
      wake();
    },
    onTiltRecenter: () => {
      tilt.recenter();
      passive = { x: 0, y: 0 };
      engine.setPassiveShift(0, 0);
      wake();
    },
    onLedToggle: () => store.dispatch({ type: 'SET_LED', on: !store.get().led }),
    onAbout: () => openSheet('about'),
    onShare: () => { shareVideo(); },
    onSaveImage: () => { void saveImage(); },
    onSaveVideo: () => { void saveVideo(); },
    onStoryRange: (hdr) => { if (videoBusy) return; storyHdr = hdr; sharedVideo = null; sheet.setShareStatus(''); sheet.setVideoStatus(''); },
    onStoryDuration: (sec) => { storySeconds = sec; sheet.setShareStatus(''); },
    onImageRatio: (ratio) => { imageRatio = ratio; },
    onTimeframe: (id) => { setTimeframe(id); },
  });

  tilt = createTilt({
    onState: (st) => {
      tiltState = st;
      lastContact = performance.now();
      if (st === 'denied' || st === 'unavailable' || st === 'off') {
        passive = { x: 0, y: 0 };
        engine.setPassiveShift(0, 0);
        lastContact = performance.now();
        scheduleDriftCheck();
      } else {
        clearDriftTimer();
        if (driftOn) stopDrift(true);
      }
      if (sheet.isOpen()) sheet.refresh();
      wake();
    },
  });

  // ---- interface visibility: art-only by default; dock opens interface + menu ----
  function applyUiOpen(on: boolean): void {
    const s = store.get();
    if (s.phase !== 'piece' || uiOpen === on) return;
    uiOpen = on;
    app.classList.toggle('is-clean', !on);
    rail.setUiOpen(on);
    if (!on) {
      resetFocus();
      activeHover = null;
      readout.hide();
      refreshNotice();
    } else {
      refreshNotice();
      showViewHint(s);
    }
    updateViewInset();
    updateVisuals();
    engine.requestRender();
  }
  function toggleUi(): void {
    applyUiOpen(!uiOpen);
  }
  function viewModes(s: AppState): PresetId[] {
    const avail = getMeta(s.trips).available;
    const art = avail.roads || avail.city || avail.compass || avail.clock || avail.odo;
    const modes: PresetId[] = [];
    if (art) modes.push('roads');
    if (avail.receipt) modes.push('receipt');
    return modes;
  }
  function activeMode(s: AppState): PresetId {
    return s.presetId === 'receipt' ? 'receipt' : 'roads';
  }
  function stepPreset(dir: 1 | -1): void {
    const s = store.get();
    if (s.phase !== 'piece') return;
    const list = viewModes(s);
    if (list.length < 2) return;
    const cur = activeMode(s);
    const idx = list.indexOf(cur);
    const next = list[(idx + dir + list.length) % list.length];
    if (next !== cur) { noteContact(); onPreset(next); }
  }
  function updateArtNav(): void {
    const s = store.get();
    if (s.phase !== 'piece') { artNav.hide(); return; }
    const list = viewModes(s);
    artNav.show();
    artNav.update(list.length > 1);
  }
  // Real browser fullscreen for the artwork. Entering hides the interface for an art-only
  // fullscreen view; leaving fullscreen (Esc, browser gesture, or the button again) keeps the
  // current interface state. On browsers without fullscreen support the interface still hides.
  function syncFullscreenState(): void {
    rail.setFullscreen(!!document.fullscreenElement);
  }
  function exitArtFullscreen(): void {
    try {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        const res = document.exitFullscreen();
        if (res && typeof (res as Promise<void>).catch === 'function') (res as Promise<void>).catch(() => { /* ignore */ });
      }
    } catch { /* ignore */ }
    syncFullscreenState();
  }
  function toggleFullscreen(): void {
    if (store.get().phase !== 'piece') return;
    if (document.fullscreenElement) { exitArtFullscreen(); return; }
    applyUiOpen(false);
    try {
      const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> | void };
      if (typeof el.requestFullscreen === 'function') {
        const res = el.requestFullscreen();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).then(() => syncFullscreenState()).catch(() => { /* denied: art-only fallback */ });
        }
      }
    } catch { /* fullscreen is optional; art-only still applies */ }
    syncFullscreenState();
    engine.requestRender();
  }
  document.addEventListener('fullscreenchange', () => { syncFullscreenState(); });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && uiOpen && store.get().phase === 'piece' && store.get().sheet === null) {
      ev.preventDefault();
      applyUiOpen(false);
    }
  });

  // ---- history-backed sheet plumbing ----
  function openSheet(name: SheetName): void {
    if (store.get().sheet === name) return;
    // Warm the lazy story/export chunk so the first Share/Save tap can open its AudioContext
    // (fallback capture path) inside the click's transient activation.
    if (name === 'more') {
      const modP = import('../render/exportVideo');
      if (!hdrProbeStarted) {
        hdrProbeStarted = true;
        void modP
          .then(({ hdrVideoReady }) => hdrVideoReady())
          .then((ok) => {
            hdrOk = ok;
            hdrProbed = true;
            if (!ok) storyHdr = false;
            if (!videoBusy && sheet.isOpen() && store.get().sheet === 'more') sheet.refresh();
          })
          .catch(() => {
            hdrOk = false;
            hdrProbed = true;
            storyHdr = false;
            if (!videoBusy && sheet.isOpen() && store.get().sheet === 'more') sheet.refresh();
          });
      }
    }
    sheetClosing = false;
    cycleActive = false;
    app.classList.remove('is-playing');
    resetAudioVisuals();
    flushReceipt();
    flushAggregate();
    noteContact();
    const wasOpen = sheet.isOpen();
    store.dispatch({ type: 'OPEN_SHEET', name });
    if (wasOpen) history.replaceState({ sheet: name }, '');
    else history.pushState({ sheet: name }, '');
  }
  function requestCloseSheet(): void {
    if (!store.get().sheet || sheetClosing) return;
    sheetClosing = true;
    if (history.state && typeof history.state === 'object' && (history.state as { sheet?: string }).sheet) {
      history.back();
    } else {
      sheetClosing = false;
      store.dispatch({ type: 'CLOSE_SHEET' });
    }
  }
  const onPopState = (): void => {
    sheetClosing = false;
    if (store.get().sheet) store.dispatch({ type: 'CLOSE_SHEET' });
  };
  window.addEventListener('popstate', onPopState);

  // ---- upload ----
  let uploadRequest = 0;
  let uploadWorker: Worker | null = null;
  type UploadWorkerResponse =
    | { id: number; ok: true; result: LoadResult }
    | { id: number; ok: false; kind: LoadErrorKind };

  function parseInWorker(bytes: ArrayBuffer, fileName: string, id: number): Promise<LoadResult> {
    const worker = new Worker(new URL('../data/upload.worker.ts', import.meta.url), { type: 'module' });
    uploadWorker = worker;
    return new Promise<LoadResult>((resolve, reject) => {
      const cleanup = (): void => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
        if (uploadWorker === worker) uploadWorker = null;
      };
      worker.onmessage = (ev: MessageEvent<UploadWorkerResponse>) => {
        if (ev.data.id !== id) return;
        cleanup();
        if (ev.data.ok) resolve(ev.data.result);
        else reject(new LoadError(ev.data.kind));
      };
      worker.onerror = () => {
        cleanup();
        reject(new LoadError('unreadable'));
      };
      worker.postMessage({ id, bytes, fileName }, [bytes]);
    });
  }

  async function handleFile(file: File): Promise<void> {
    boot.cancelIntro();
    if (contextLost) { store.dispatch({ type: 'FAILED', kind: 'webgl' }); return; }
    if (file.size > MAX_FILE_BYTES) {
      store.dispatch({ type: 'FAILED', kind: 'too-big' });
      return;
    }
    const req = ++uploadRequest;
    if (uploadWorker) { try { uploadWorker.terminate(); } catch { /* ignore */ } uploadWorker = null; }
    boot.setBusyLabel(COPY.boot.readingExport);
    store.dispatch({ type: 'PARSING' });
    let trips: Trip[] | null = null;
    let rejected = 0;
    let assumed = false;
    let estimated = false;
    let failKind: LoadErrorKind | null = null;
    try {
      const buf = await file.arrayBuffer();
      if (req !== uploadRequest) return;
      // The same-origin upload worker already carries the data pipeline; only the rare browser
      // without Worker support loads it into the entry runtime on demand.
      const res = typeof Worker === 'function'
        ? await parseInWorker(buf, file.name, req)
        : (await import('../data/index')).loadTrips(new Uint8Array(buf), file.name);
      if (req !== uploadRequest) return;
      trips = res.trips;
      rejected = res.rejected;
      assumed = res.assumedMiles;
      estimated = res.distanceEstimated;
    } catch (err) {
      failKind = err instanceof LoadError ? err.kind : 'unreadable';
    }
    if (req !== uploadRequest) return;
    if (trips) {
      rejectedRows = rejected;
      assumedMiles = assumed;
      distanceEstimated = estimated;
      randomSource = false;
      try {
        await Promise.all([boot.finishUpload(), loadArtBuilders()]);
        if (req !== uploadRequest) return;
        store.dispatch({ type: 'LOADED', trips });
      } catch {
        store.dispatch({ type: 'FAILED', kind: 'render' });
      }
    } else {
      store.dispatch({ type: 'FAILED', kind: failKind ?? 'unreadable' });
    }
  }

  async function useRandomData(): Promise<void> {
    boot.cancelIntro();
    if (contextLost) { store.dispatch({ type: 'FAILED', kind: 'webgl' }); return; }
    const req = ++uploadRequest;
    if (uploadWorker) { try { uploadWorker.terminate(); } catch { /* ignore */ } uploadWorker = null; }
    boot.setBusyLabel(COPY.boot.generating);
    store.dispatch({ type: 'PARSING' });
    let trips: Trip[] | null = null;
    try {
      const { randomTrips } = await import('../data/randomTrips');
      // Yield once so the loader ring paints before the synchronous sample build.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (req !== uploadRequest) return;
      trips = randomTrips();
    } catch {
      trips = null;
    }
    if (req !== uploadRequest) return;
    if (trips && trips.length > 0) {
      rejectedRows = 0;
      assumedMiles = false;
      distanceEstimated = false;
      randomSource = true;
      try {
        await Promise.all([boot.finishUpload(), loadArtBuilders()]);
        if (req !== uploadRequest) return;
        store.dispatch({ type: 'LOADED', trips });
      } catch {
        store.dispatch({ type: 'FAILED', kind: 'render' });
      }
    } else {
      store.dispatch({ type: 'FAILED', kind: 'render' });
    }
  }

  let savingImage = false;
  async function buildImageBlob(
    s: AppState, ratio: ImageRatio, artIndex: number, style: StyleInput, viewW: number, viewH: number,
  ): Promise<Blob> {
    const { exportPng } = await import('../render/exportPng');
    return exportPng({
      presetId: s.presetId, trips: s.trips, cutoff: s.cutoff, seed: s.seed,
      camera: s.camera, artIndex, style, viewW, viewH, ratio,
    });
  }

  async function saveImage(): Promise<void> {
    if (savingImage) return;
    const s = store.get();
    if (s.phase !== 'piece' || s.trips.length === 0) return;
    savingImage = true;
    const ratio = imageRatio;
    const artIndex = sceneArtIndex;
    const style = styleInput(cycleStyle);
    const size = engine.getSize();
    try {
      requestCloseSheet();
      const { downloadPng } = await import('../render/exportPng');
      const blob = await buildImageBlob(s, ratio, artIndex, style, size.w, size.h);
      downloadPng(blob, s.presetId, ratio);
      clearExtraNotice();
    } catch {
      showExtraNotice(COPY.share.saveFailed);
    } finally {
      savingImage = false;
    }
  }

  /** Three 5 s story acts: what is on screen now, then the next two cycle acts after it. */
  function buildStorySegments(s: AppState): StorySegment[] {
    // During the 1.2 s pre-boundary dissolve the incoming work's geometry/style are already on
    // screen while cycleAct still names the outgoing act; storySegmentsFor derives segment 0
    // from sceneArtIndex/cycleStyle and continues from that on-screen act so the first clip's
    // art, style and firstScene (currentScene) all agree.
    const plans = storySegmentsFor(s.presetId, s.seed, worksFor(s), {
      clockAct: cycleAct, incomingAct: cycleIncomingAct, sceneArtIndex, style: cycleStyle,
    });
    const segs = plans.map((seg) => ({
      artIndex: seg.artIndex, style: styleInput(seg.style), styleIndex: seg.styleIndex,
    }));
    return segs;
  }

  function storyOverlayData(s: AppState): StoryOverlay {
    const cutoff = Number.isFinite(s.cutoff) ? s.cutoff : Infinity;
    const trips = s.trips.filter((t) => t.t0 <= cutoff);
    return {
      brand: COPY.story.brand,
      data: storyInsight(s.presetId, trips),
    };
  }

  let videoBusy = false;
  let sharedVideo: { key: string; result: StoryExportResult } | null = null;
  let nextTripSetId = 1;
  const tripSetIds = new WeakMap<Trip[], number>();
  function tripSetId(trips: Trip[]): number {
    let id = tripSetIds.get(trips);
    if (!id) { id = nextTripSetId++; tripSetIds.set(trips, id); }
    return id;
  }

  function videoCacheKey(s: AppState, seconds: StoryDuration): string {
    return [tripSetId(s.trips), s.timeframe, s.presetId, s.seed, s.cutoff, s.trips.length, sceneArtIndex, cycleAct, seconds, storyHdr ? 'hdr10' : 'sdr', JSON.stringify(styleInput(cycleStyle))].join('|');
  }

  async function renderStoryVideo(seconds: StoryDuration, mode: 'save' | 'share', hdr = false): Promise<StoryExportResult> {
    const s = store.get();
    const presetId = s.presetId;
    let phase: StoryExportPhase = 'preparing';
    let lastStatus = '';
    const setStatus = (text: string): void => {
      if (text === lastStatus) return;
      lastStatus = text;
      if (mode === 'share') sheet.setShareStatus(text);
      else sheet.setVideoStatus(text);
    };
    const stage = (label: string, percent: number): void => {
      setStatus(COPY.sheet.videoStage(label, Math.max(0, Math.min(100, Math.round(percent)))));
    };
    // One monotonic overall percentage across stages: preparing 0%, audio 2-38% (estimated while
    // the OfflineAudioContext renders on the audio thread; suspend() checkpoints slowed the render
    // dramatically, so this eases toward 38%), frames 38-94% (exact), finishing 96%, recording
    // 0-94% (exact elapsed time). Shown with a 1-2 word stage label.
    let audioTimer = 0;
    let audioStart = 0;
    const stopAudioEstimate = (): void => {
      if (audioTimer) { window.clearInterval(audioTimer); audioTimer = 0; }
    };
    const startAudioEstimate = (): void => {
      stopAudioEstimate();
      audioStart = performance.now();
      stage(COPY.sheet.videoAudio, 2);
      audioTimer = window.setInterval(() => {
        if (phase !== 'audio') return;
        const t = (performance.now() - audioStart) / 1000;
        stage(COPY.sheet.videoAudio, 2 + (t / (t + 8)) * 36);
      }, 300);
    };
    const onPhase = (p: StoryExportPhase): void => {
      phase = p;
      if (p === 'audio') startAudioEstimate();
      else {
        stopAudioEstimate();
        if (p === 'frames') stage(COPY.sheet.videoRendering, 38);
        else if (p === 'recording') stage(COPY.sheet.videoRecording, 0);
        else if (p === 'finishing') stage(COPY.sheet.videoFinishing, 96);
        else stage(COPY.sheet.videoPreparing, 0);
      }
    };
    try {
      // Immediate feedback on the click: audio preparation can take a while before the first
      // video frame exists, so the sheet reports phase + percentage from the start.
      onPhase('preparing');
      const size = engine.getSize();
      const segments = buildStorySegments(s);
      const { exportStoryVideo, exportHdrStoryVideo } = await import('../render/exportVideo');
      const run = hdr ? exportHdrStoryVideo : exportStoryVideo;
      return await run({
        presetId, trips: s.trips, cutoff: s.cutoff, seed: s.seed, artIndex: sceneArtIndex,
        style: segments[0].style, styleIndex: segments[0].styleIndex,
        segments, overlay: storyOverlayData(s), viewW: size.w, firstScene: currentScene ?? undefined, seconds,
        onPhase,
        onProgress: (f, sec) => {
          if (phase === 'recording') stage(COPY.sheet.videoRecording, Math.min(1, sec / seconds) * 94);
          else if (phase === 'frames') stage(COPY.sheet.videoRendering, 38 + Math.max(0, Math.min(1, f)) * 56);
        },
      });
    } finally {
      stopAudioEstimate();
    }
  }

  async function renderStoryVideoWithFallback(
    seconds: StoryDuration, mode: 'save' | 'share',
  ): Promise<{ res: StoryExportResult; fellBack: boolean }> {
    if (!storyHdr) return { res: await renderStoryVideo(seconds, mode, false), fellBack: false };
    try {
      return { res: await renderStoryVideo(seconds, mode, true), fellBack: false };
    } catch {
      // HDR export unavailable mid-flight: fall back to SDR and reflect that in the toggle.
      storyHdr = false;
      // The range radio is rendered from getContext().storyHdr, so re-render the open sheet now
      // (it stays read-only while videoBusy) or HDR10 would stay selected/aria-checked while the
      // fallback exports SDR. Refresh before writing the status so the fresh DOM keeps the message.
      if (sheet.isOpen() && sheet.name() === 'more') sheet.refresh();
      const msg = COPY.sheet.hdrRetrySdr;
      if (mode === 'share') sheet.setShareStatus(msg); else sheet.setVideoStatus(msg);
      showExtraNotice(msg);
      return { res: await renderStoryVideo(seconds, mode, false), fellBack: true };
    }
  }

  async function saveVideo(): Promise<void> {
    if (videoBusy) return;
    const s = store.get();
    if (s.phase !== 'piece' || s.trips.length === 0) return;
    videoBusy = true;
    const seconds = storySeconds;
    try {
      sheet.setShareStatus('');
      sheet.setVideoBusy(true);
      sheet.setVideoStatus('');
      const { res, fellBack } = await renderStoryVideoWithFallback(seconds, 'save');
      sharedVideo = { key: videoCacheKey(s, seconds), result: res };
      const { downloadStoryVideo } = await import('../render/exportVideo');
      downloadStoryVideo(res.blob, s.presetId, res.format, res.seconds);
      sheet.setVideoStatus('');
      if (store.get().sheet) requestCloseSheet();
      clearExtraNotice();
      if (fellBack) showExtraNotice(COPY.sheet.hdrFallback);
      else if (res.format.ext === 'webm') showExtraNotice(COPY.sheet.webmFallback);
    } catch {
      sheet.setVideoStatus(COPY.sheet.videoFailed);
      showExtraNotice(COPY.sheet.videoFailed);
    } finally {
      sheet.setVideoBusy(false);
      videoBusy = false;
    }
  }

  function videoShareName(result: StoryExportResult, presetId: string): string {
    const ext = result.format?.ext ?? (result.mime.includes('webm') ? 'webm' : 'mp4');
    const tag = result.format ? result.format.codec.toLowerCase().replace(/[^a-z0-9]/g, '') : 'video';
    const hdr = result.format?.hdr ? '-hdr10' : '';
    return `tripfield-${presetId}-story-9x16-${result.seconds}s${hdr}-${tag}.${ext}`;
  }

  function fallbackSaveVideo(result: StoryExportResult, s: AppState, notice: string): void {
    sheet.setShareStatus(notice);
    void import('../render/exportVideo').then(({ downloadStoryVideo }) => {
      downloadStoryVideo(result.blob, s.presetId, result.format, result.seconds);
      showExtraNotice(notice);
    }).catch(() => showExtraNotice(COPY.sheet.videoFailed));
  }

  interface ShareNavigator {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  }

  /**
   * Hand the finished 9:16 MP4 to the OS share sheet. Must be called synchronously from the
   * Share tap when a cached result exists so transient user activation is still valid.
   */
  function attemptVideoShare(result: StoryExportResult, s: AppState, fromGesture: boolean): void {
    const file = new File([result.blob], videoShareName(result, s.presetId), { type: result.mime.split(';')[0].trim() || 'video/mp4' });
    const payload: ShareData = { files: [file], title: COPY.story.brand };
    const nav = (typeof navigator !== 'undefined' ? navigator : null) as ShareNavigator | null;
    if (!nav || typeof nav.share !== 'function') { fallbackSaveVideo(result, s, COPY.share.videoNotAvailable); return; }
    const onReject = (err: unknown): void => {
      const name = (err as { name?: string } | null)?.name;
      if (name === 'AbortError') {
        if (!fromGesture) sheet.setShareStatus(COPY.share.videoReady);
        return;
      }
      // After a long render the tap's transient activation has usually expired: keep the finished
      // video cached and ask for one more tap, which then calls navigator.share inside the gesture.
      if (!fromGesture) sheet.setShareStatus(COPY.share.videoReady);
      else fallbackSaveVideo(result, s, COPY.share.videoFailed);
    };
    try {
      if (typeof nav.canShare === 'function' && !nav.canShare(payload)) { fallbackSaveVideo(result, s, COPY.share.videoNotAvailable); return; }
      const pending = nav.share(payload);
      if (pending && typeof pending.then === 'function') {
        pending.then(() => { sheet.setShareStatus(''); }).catch(onReject);
      } else {
        sheet.setShareStatus('');
      }
    } catch (err) {
      onReject(err);
    }
  }

  function shareVideo(): void {
    if (videoBusy) return;
    const s = store.get();
    if (s.phase !== 'piece' || s.trips.length === 0) return;
    const seconds = storySeconds;
    const key = videoCacheKey(s, seconds);
    if (sharedVideo && sharedVideo.key === key) {
      sheet.setShareStatus('');
      attemptVideoShare(sharedVideo.result, s, true);
      return;
    }
    videoBusy = true;
    sheet.setShareStatus('');
    sheet.setVideoBusy(true);
    sheet.setSharePreparing(true);
    void (async () => {
      try {
        const { res, fellBack } = await renderStoryVideoWithFallback(seconds, 'share');
        sharedVideo = { key: videoCacheKey(store.get(), seconds), result: res };
        sheet.setSharePreparing(false);
        attemptVideoShare(res, s, false);
        if (fellBack) showExtraNotice(COPY.sheet.hdrFallback);
      } catch {
        sheet.setShareStatus(COPY.share.videoPrepareFailed);
        showExtraNotice(COPY.share.videoPrepareFailed);
      } finally {
        sheet.setSharePreparing(false);
        sheet.setVideoBusy(false);
        videoBusy = false;
      }
    })();
  }

  function resetAudioVisuals(): void {
    if (audioAppendTimer) { window.clearTimeout(audioAppendTimer); audioAppendTimer = 0; }
    audio.stop();
    audioAttached = false;
    audioReactive = { level: 0, bass: 0, high: 0 };
    engine.setAudioReactive(0, 0);
    audioVeil.style.opacity = '0';
  }

  function isAmbient(kind: AudioEvent['kind']): boolean {
    return kind === 'pad' || kind === 'drone' || kind === 'air';
  }

  /**
   * Build one continuous stretch of score: a single ambient bed spanning the chunk (plus 3 s tail
   * overlap for the next chunk) with per-act melodic/rhythmic layers mixed on top. Same preset key
   * throughout, so art changes inside the category never restart or key-shift the music.
   */
  function buildStreamChunk(s: AppState, startAct: number, skipSec: number, acts: number): { events: AudioEvent[]; durSec: number } {
    const m = getMeta(s.trips);
    const total = actSec * acts - skipSec;
    const events: AudioEvent[] = [];
    const firstRef = refFor(s, startAct);
    // Phase-1 composed score (docs/2026-12-29-phase1-registers-design.md §3.3): groove clock +
    // moving harmony + melody contour + phrases, one call per act. Same AudioEvent format, so the
    // existing engine/voices consume it unchanged.
    const ambientBase = buildComposedEvents(s.trips, s.presetId, m.tMax, s.seed, {
      durationSec: total + 3, direction: 'forward', styleIndex: firstRef.styleIndex, actIndex: startAct,
    });
    for (const ev of ambientBase) {
      // buildComposedScore clamps its duration at MAX_DURATION_SEC (80 s); a four-act stream chunk
      // on a large export can run longer (up to 131 s). Stretch the single ambient bed to the full
      // chunk (+3 s overlap) so the harmonic floor does not drop out mid-chunk.
      if (isAmbient(ev.kind)) events.push({ ...ev, dur: total + 3 });
    }
    for (let j = 0; j < acts; j++) {
      const act = startAct + j;
      const skip = j === 0 ? skipSec : 0;
      const ref = refFor(s, act);
      const base = buildComposedEvents(s.trips, s.presetId, m.tMax, s.seed, {
        durationSec: actSec, direction: 'forward', styleIndex: ref.styleIndex, actIndex: act,
      });
      const shift = j === 0 ? -skip : (actSec - skipSec) + (j - 1) * actSec;
      for (const ev of base) {
        if (isAmbient(ev.kind)) continue;
        if (j === 0 && skip > 0 && ev.at < skip) {
          if (typeof ev.dur === 'number' && ev.dur > 0) {
            const rem = ev.dur - (skip - ev.at);
            if (rem > 0.2) events.push({ ...ev, at: shift, dur: Math.min(rem, actSec - skip) });
          }
          continue;
        }
        const at = ev.at + shift;
        if (at < total - 0.01) events.push({ ...ev, at });
      }
    }
    events.sort((a, b) => a.at - b.at);
    return { events, durSec: total };
  }

  function startAudioStream(s: AppState, act: number, localMs: number, crossfadeMs = 0): void {
    if (!s.sound || !audio.enabled || reduced) return;
    if (audioAppendTimer) { window.clearTimeout(audioAppendTimer); audioAppendTimer = 0; }
    try {
      audio.setPreset(s.presetId);
      const skipSec = Math.max(0, Math.min(actSec - 0.15, localMs / 1000));
      const chunk = buildStreamChunk(s, act, skipSec, STREAM_ACTS);
      audio.startReplay(chunk.events, (chunk.durSec + 3) * 1000, 0, { crossfadeSec: crossfadeMs / 1000 });
      streamNextAct = act + STREAM_ACTS;
      streamEndSec = chunk.durSec;
      audioAttached = true;
    } catch {
      /* audio is best-effort; the artwork must keep playing */
    }
  }

  function appendAudioStream(s: AppState): void {
    if (!audio.enabled || !audioAttached || audioAppendTimer) return;
    if (audio.getReplayRemainingSec() > 20) return;
    // Build the next four-act chunk outside the animation frame; it costs 15-60 ms of synthesis.
    const presetId = s.presetId;
    audioAppendTimer = window.setTimeout(() => {
      audioAppendTimer = 0;
      const cur = store.get();
      if (!audio.enabled || !audioAttached || cur.presetId !== presetId || reduced) return;
      try {
        const chunk = buildStreamChunk(cur, streamNextAct, 0, STREAM_ACTS);
        const shift = streamEndSec;
        audio.appendReplay(chunk.events.map((ev) => ({ ...ev, at: ev.at + shift })), shift + chunk.durSec + 3);
        streamNextAct += STREAM_ACTS;
        streamEndSec += chunk.durSec;
      } catch {
        /* best effort */
      }
    }, 0);
  }

  function onSound(): void {
    const s = store.get();
    if (s.sound && (audio.enabled || audio.enabling)) {
      soundRequest += 1; // invalidate any enable still being awaited
      audio.disable();
      store.dispatch({ type: 'SET_SOUND', on: false });
      resetAudioVisuals();
      return;
    }
    // Either the normal off -> on path, or the UI says ON but the context has died (closed):
    // in both cases (re)build/resume via enable(), without flipping the store off first.
    const req = ++soundRequest;
    if (!s.sound) store.dispatch({ type: 'SET_SOUND', on: true });
    // enable() constructs AudioContext synchronously inside this click turn, then awaits resume().
    void audio.enable().then((ok) => {
      // A later toggle superseded this request (on → off, or on → off → on); ignore its outcome.
      if (req !== soundRequest) return;
      const cur = store.get();
      if (!cur.sound) return;
      if (!ok) {
        store.dispatch({ type: 'SET_SOUND', on: false });
        audioAttached = false;
        resetAudioVisuals();
        showExtraNotice(COPY.audio.unavailable);
        return;
      }
      audio.setPreset(cur.presetId);
      clearExtraNotice();
      if (cycleActive) {
        // A closed AudioContext rebuilds the engine via enable(); audioAttached may still be true
        // from the dead context, so restart the stream when nothing is actually playing.
        if (!audioAttached || audio.getReplayRemainingSec() <= 0) {
          audioAttached = false;
          startAudioStream(cur, cycleFrame.act, cycleFrame.localMs, 0);
        }
      }
    });
  }

  // ---- RECEIPT is rebuilt on coalesced trip crossings, not every animation frame ----
  function clearReceiptTimer(): void {
    if (receiptTimer) { window.clearTimeout(receiptTimer); receiptTimer = 0; }
  }
  function scheduleReceiptBuild(): void {
    if (receiptTimer) return;
    const wait = Math.max(0, 110 - (performance.now() - receiptLastBuild));
    receiptTimer = window.setTimeout(() => {
      receiptTimer = 0;
      const cur = store.get();
      if (cur.phase !== 'piece' || cur.presetId !== 'receipt' || !currentScene) return;
      receiptLastBuild = performance.now();
      receiptBuiltCutoff = cur.cutoff;
      currentCutoff = cur.cutoff;
      safeBuildScene(cur, cur.cutoff, sceneArtIndex);
    }, wait);
  }
  function flushReceipt(): void {
    if (store.get().phase !== 'piece' || store.get().presetId !== 'receipt' || !currentScene) return;
    if (receiptBuiltCutoff === store.get().cutoff && receiptTimer === 0) return;
    clearReceiptTimer();
    const cur = store.get();
    receiptLastBuild = performance.now();
    receiptBuiltCutoff = cur.cutoff;
    currentCutoff = cur.cutoff;
    safeBuildScene(cur, cur.cutoff, sceneArtIndex);
  }

  // ---- aggregate presets (CITY, CLOCK): rebuilds coalesced per burst of crossings and quantised
  // to 25% reveal steps (see aggregateRevealDue) so the act-0 reveal does ~4 builds, not ~10 ----
  function clearAggregateTimer(): void {
    if (aggregateTimer) { window.clearTimeout(aggregateTimer); aggregateTimer = 0; }
  }
  function scheduleAggregateBuild(): void {
    if (aggregateTimer) return;
    aggregateTimer = window.setTimeout(() => {
      aggregateTimer = 0;
      const cur = store.get();
      if (cur.phase !== 'piece' || cur.presetId === 'receipt' || !PRESETS[cur.presetId].aggregate || !currentScene) return;
      aggregateBuiltCutoff = cur.cutoff;
      currentCutoff = cur.cutoff;
      if (!safeBuildScene(cur, cur.cutoff, sceneArtIndex)) return;
      updateVisuals();
    }, 90);
  }
  function flushAggregate(): void {
    if (!aggregateTimer) return;
    clearAggregateTimer();
    const cur = store.get();
    if (cur.phase !== 'piece' || cur.presetId === 'receipt' || !PRESETS[cur.presetId].aggregate || !currentScene) return;
    aggregateBuiltCutoff = cur.cutoff;
    currentCutoff = cur.cutoff;
    if (!safeBuildScene(cur, cur.cutoff, sceneArtIndex)) return;
    updateVisuals();
  }

  // ---- procedural loop: art type changes every 16 s, style is mixed/randomised each act ----
  function styleInput(style: ArtStyle) {
    return {
      accent: style.accent, ink: style.ink, glyph: style.glyph,
      waveAmp: style.waveAmp, waveSpeed: style.waveSpeed, phase: style.phase,
      texture: style.texture, index: style.phase,
    };
  }
  function paintStyleChrome(style: ArtStyle): void {
    piece.dataset.artPreset = store.get().presetId;
    piece.dataset.texture = style.texture;
    piece.style.setProperty('--art-accent', style.accent);
  }
  function applyStyle(style: ArtStyle): void {
    engine.setStyle(styleInput(style));
    paintStyleChrome(style);
  }
  function actScene(s: AppState, artIndex: number, cutoff: number, presetId: PresetId = s.presetId): PresetScene {
    const sliceReveal = !PRESETS[presetId].aggregate && presetId !== 'receipt';
    return buildArtSceneNow(presetId, artIndex, s.trips, sliceReveal ? Infinity : cutoff, s.seed);
  }
  function sceneShotPoints(scene: PresetScene, preset: PresetId): Vec3[] {
    if (preset === 'receipt') {
      const c = scene.bounds;
      return [[(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2]];
    }
    const all: Vec3[] = [];
    const seen = new Set<string>();
    const push = (v: Vec3): void => {
      if (!v.every((n) => Number.isFinite(n))) return;
      const k = `${v[0].toFixed(2)},${v[1].toFixed(2)},${v[2].toFixed(2)}`;
      if (seen.has(k)) return;
      seen.add(k);
      all.push([v[0], v[1], v[2]]);
    };
    for (const h of scene.hits) {
      // Aim at the actual data anchors (pickup/drop-off/ride node), not the midpoint between them.
      if (h.ray && h.b) push(h.b);
      else {
        push(h.a);
        if (h.b) push(h.b);
      }
      if (all.length >= 420) break;
    }
    if (all.length === 0) {
      const c = scene.bounds;
      return [[(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2]];
    }
    // Prefer locally dense neighbourhoods so extreme close-ups always land inside the artwork.
    const R2 = 0.30 * 0.30;
    const scores = all.map((p) => {
      let n = 0;
      for (const q of all) {
        const dx = p[0] - q[0]; const dy = p[1] - q[1]; const dz = p[2] - q[2];
        if (dx * dx + dy * dy + dz * dz < R2) n++;
      }
      return n;
    });
    const sorted = scores.slice().sort((a, b) => a - b);
    const cut = all.length > 24 ? sorted[Math.floor(sorted.length * 0.35)] : 0;
    const dense: Vec3[] = [];
    for (let i = 0; i < all.length; i++) if (scores[i] >= cut) dense.push(all[i]);
    const src = dense.length > 0 ? dense : all;
    const out: Vec3[] = [];
    const want = Math.min(48, src.length);
    for (let s = 0; s < want; s++) out.push(src[Math.floor((s * src.length) / want)]);
    return out;
  }
  function freshCine(scene: PresetScene, style: ArtStyle, preset: PresetId, keepTarget: boolean): void {
    cinePoints = sceneShotPoints(scene, preset);
    cineSeed = (((cineSeed * 1664525 + 1013904223) >>> 0)
      ^ Math.imul(Math.floor(style.phase * 1000) + 3, 0x9e3779b1)
      ^ Math.imul(cycleAct + 1, 0x85ebca6b)) >>> 0;
    const nextIdx = Math.abs(cineSeed) % cinePoints.length;
    cineGoal = cinePoints[nextIdx].slice() as Vec3;
    if (!keepTarget || !cineHasTarget) {
      cineTarget = cineGoal.slice() as Vec3;
      cineHasTarget = true;
    }
  }
  function clearIncomingPrebuild(): void {
    if (prebuildTimer) { window.clearTimeout(prebuildTimer); prebuildTimer = 0; }
    prebuildAct = -1;
    pendingIncoming = null;
  }
  function scheduleIncomingPrebuild(s: AppState, act: number): void {
    if (prebuildTimer || pendingIncoming || prebuildAct === act || s.sheet !== null || reduced) return;
    prebuildAct = act;
    const presetId = s.presetId;
    const tripsRef = s.trips;
    prebuildTimer = window.setTimeout(() => {
      prebuildTimer = 0;
      const cur = store.get();
      if (cur.phase !== 'piece' || cur.presetId !== presetId || cur.trips !== tripsRef || reduced || cur.sheet !== null) return;
      try {
        const ref = refFor(cur, act);
        const m = getMeta(cur.trips);
        const rp = ref.presetId ?? cur.presetId;
        const scene = actScene(cur, ref.artTypeIndex, m.tMax, rp);
        pendingIncoming = { act, presetId: rp, tripsRef, scene, style: ref.style };
      } catch {
        /* enterIncomingAct will retry once at the boundary and report a failure cleanly */
      }
    }, 0);
  }
  function enterIncomingAct(s: AppState, incomingAct: number): void {
    const ref = refFor(s, incomingAct);
    const refPreset = ref.presetId ?? s.presetId;
    const pre = pendingIncoming && pendingIncoming.act === incomingAct
      && pendingIncoming.presetId === refPreset && pendingIncoming.tripsRef === s.trips
      ? pendingIncoming : null;
    pendingIncoming = null;
    const style = pre ? pre.style : ref.style;
    const m = getMeta(s.trips);
    let scene: PresetScene;
    if (pre) {
      scene = pre.scene;
    } else {
      try {
        scene = actScene(s, ref.artTypeIndex, m.tMax, refPreset);
      } catch {
        // Mark the act as failed once; keep the current layer/label and never retry every frame.
        cycleIncomingFailedAct = incomingAct;
        return;
      }
    }
    cycleIncomingAct = incomingAct;
    cycleIncomingFailedAct = -1;
    cycleArtIndex = ref.artTypeIndex;
    cycleStyle = style;
    sceneArtIndex = ref.artTypeIndex;
    engine.transitionTo(scene, styleInput(style), CROSS_MS);
    buildElapsed = 0;
    engine.setBuildProgress(0);
    currentScene = scene;
    sceneDefaultCam = cameraOf(scene);
    const switchedChapter = refPreset !== currentPresetId;
    currentPresetId = refPreset;
    engine.setParallaxMode(parallaxModeFor(refPreset));
    if (switchedChapter) engine.setCamera(cameraOf(scene));
    updateVisibleHits();
    validateFocus();
    updateVisuals();
    paintStyleChrome(style);
    freshCine(scene, style, refPreset, true);
    cycleLabel = actLabel(artMetaAt(refPreset, ref.artTypeIndex).name, style);
    updateRail(s);
    engine.requestRender();
  }
  function applyCycleFrame(frame: CycleFrame, s: AppState): void {
    // Whole artwork changes at every 16 s boundary: the incoming art type + mixed style is built
    // during the dissolve window while the current one is still on screen.
    if (frame.incomingAct !== null && frame.incomingAct !== cycleIncomingAct && frame.incomingAct !== cycleIncomingFailedAct) {
      enterIncomingAct(s, frame.incomingAct);
    }
    // First-act reveal cutoff. Later acts always show the full data set.
    if (Math.abs(frame.cutoff - s.cutoff) > 0.5) {
      store.dispatch({ type: 'SET_CUTOFF', ms: frame.cutoff });
    }
    engine.setMotionTime(performance.now() / 1000);
    if (frame.act !== cycleAct) {
      cycleAct = frame.act;
      const ref = refFor(s, frame.act);
      // Only adopt the incoming act's label/style if its scene actually transitioned in.
      if (sceneArtIndex === ref.artTypeIndex) {
        currentPresetId = ref.presetId ?? s.presetId;
        cycleArtIndex = ref.artTypeIndex;
        cycleStyle = frame.style;
        cycleLabel = actLabel(artMetaAt(currentPresetId, ref.artTypeIndex).name, frame.style);
        paintStyleChrome(frame.style);
        audio.setPreset(currentPresetId);
      }
      updateRail(s);
    }
    // Prebuild the next act's geometry outside the animation frame once this act is past halfway.
    if (!reduced && s.sheet === null && frame.incomingAct === null && frame.progress > 0.5) {
      scheduleIncomingPrebuild(s, frame.act + 1);
    }
    // Audio runs as one endless stream (appendAudioStream in the frame handler); no act restarts.
  }
  function beginCycle(): void {
    const s = store.get();
    if (reduced || s.phase !== 'piece') { cycleActive = false; app.classList.remove('is-playing'); return; }
    clearIncomingPrebuild();
    const m = getMeta(s.trips);
    const firstRef = refFor(s, 0);
    // After a reduced-motion / sheet reset the engine may still hold a later act's scene; make sure
    // act 0's art type is the one on screen before its style, label and build reveal are applied.
    const firstPreset = firstRef.presetId ?? s.presetId;
    currentPresetId = firstPreset;
    if (!currentScene || sceneArtIndex !== firstRef.artTypeIndex) {
      if (!safeBuildScene(s, s.cutoff, firstRef.artTypeIndex, firstPreset)) return;
    }
    cycleResetPending = false;
    cycleIncomingFailedAct = -1;
    cycleActive = true;
    cycleElapsed = 0;
    cycleAct = 0;
    cycleIncomingAct = -1;
    cycleArtIndex = firstRef.artTypeIndex;
    cycleFrame = cycleAt(0, m.tMin, m.tMax, artMetaCount(s.presetId), s.seed, actMs, worksFor(s));
    cycleStyle = cycleFrame.style;
    cycleLabel = actLabel(artMetaAt(currentPresetId, cycleFrame.artTypeIndex).name, cycleStyle);
    applyStyle(cycleStyle);
    paintStyleChrome(cycleStyle);
    buildElapsed = 0;
    engine.setBuildProgress(0);
    if (currentScene) freshCine(currentScene, cycleStyle, currentPresetId, false);
    camMoveKey = '';
    camMoveTime = 0;
    camNextRetarget = 0;
    cineVel = [0, 0, 0];
    const firstHead = buildHeadAt(currentScene, 0);
    if (firstHead) { cineGoal = firstHead.slice() as Vec3; cineTarget = firstHead.slice() as Vec3; cineHasTarget = true; }
    // Autopilot starts immediately with a soft ramp; any visitor input claims the camera.
    cineOwned = true;
    cineResuming = true;
    cineMix = 0;
    lastCameraControl = performance.now();
    app.classList.add('is-playing');
    updateRail(s);
    engine.requestRender();
  }
  function pauseCycle(): void {
    cycleActive = false;
    app.classList.remove('is-playing');
    flushReceipt();
    flushAggregate();
  }

  function onPreset(id: PresetId): void {
    const s = store.get();
    if (s.phase !== 'piece') return;
    const av = getMeta(s.trips).available;
    let target = id;
    // The Art chip is a unified reel across all five art chapters; if its base chapter (roads) is
    // unavailable on this export, enter Art through any other available art chapter.
    if (id === 'roads' && !av.roads) {
      const alt = (['roads', 'city', 'compass', 'clock', 'odo'] as const).find((p) => av[p]);
      if (!alt) return;
      target = alt;
    }
    if (s.presetId === target) return;
    if (!av[target]) return;
    noteContact();
    if (fallbackNotice) {
      // A manual view choice supersedes the timeframe fallback explanation.
      fallbackNotice = '';
      if (extraNotice) extraNotice = '';
      refreshNotice();
    }
    try {
      store.dispatch({ type: 'SET_PRESET', id: target });
      audio.setPreset(target);
    } catch {
      store.dispatch({ type: 'FAILED', kind: 'render' });
    }
  }

  /**
   * Switch the active timeframe (All time / last 12 months / last 6 months). Ignored while an
   * image or video export is in flight so an export can never mix two trip sets. Share/video
   * statuses and the cached story video are cleared; sync() rebuilds the scene, programme, audio
   * and notices for the new active trips and keeps an open More sheet in place.
   */
  function setTimeframe(id: TimeframeId): void {
    const s = store.get();
    if (s.phase !== 'piece' || s.allTrips.length === 0) return;
    if (videoBusy || savingImage) {
      if (sheet.isOpen()) sheet.refresh();
      return;
    }
    if (!isTimeframeId(id) || s.timeframe === id) return;
    sharedVideo = null;
    sheet.setShareStatus('');
    sheet.setVideoStatus('');
    resetAudioVisuals();
    // Pure reducer; sync() below handles the scene, programme, notices and open-sheet refresh.
    store.dispatch({ type: 'SET_TIMEFRAME', id });
  }

  // ---- drift ----
  function stopDrift(commit: boolean): void {
    if (!driftOn) { engine.setDrift(false); return; }
    const deg = engine.getDriftDeg();
    driftOn = false;
    if (commit && Math.abs(deg) > 1e-4) {
      const cam = store.get().camera;
      store.dispatch({ type: 'SET_CAMERA', cam: { az: cam.az + deg, pol: cam.pol, dist: cam.dist } });
    }
    engine.setDrift(false);
  }
  function clearDriftTimer(): void {
    if (driftTimer) { window.clearTimeout(driftTimer); driftTimer = 0; }
  }
  function scheduleDriftCheck(): void {
    clearDriftTimer();
    const s = store.get();
    if (s.phase !== 'piece' || s.sheet !== null || reduced || driftOn) return;
    if (s.presetId !== 'roads' && s.presetId !== 'city') return;
    if (gestureActive || activeHover !== null) return;
    if (tiltState === 'on' || tiltState === 'calibrating') return;
    if (pinKey !== null || previewKey !== null) return;
    const wait = Math.max(0, lastContact + 6000 - performance.now());
    driftTimer = window.setTimeout(() => {
      driftTimer = 0;
      engine.requestRender();
    }, wait + 16);
  }
  function noteContact(): void {
    lastContact = performance.now();
    if (driftOn) stopDrift(true);
    scheduleDriftCheck();
  }
  function canDrift(now: number): boolean {
    const s = store.get();
    if (s.phase !== 'piece' || s.sheet !== null || reduced) return false;
    if (s.presetId !== 'roads' && s.presetId !== 'city') return false;
    if (gestureActive || activeHover !== null) return false;
    if (tiltState === 'on' || tiltState === 'calibrating') return false;
    if (pinKey !== null || previewKey !== null) return false;
    return now - lastContact > 6000;
  }

  // ---- projection + focus ----
  function projectShifted(v: Vec3): ScreenPoint | null {
    const p = engine.project(v);
    if (!p) return null;
    const d = depthFor(store.get().presetId, v);
    if (d === 0) return p;
    return { x: clean(p.x + passive.x * d), y: clean(p.y + passive.y * d) };
  }
  const projectHit = (v: Vec3): ScreenPoint => projectShifted(v) ?? { x: -1e6, y: -1e6 };
  const hitOf = (key: number | null): Hit | null => (key === null ? null : visibleMap.get(key) ?? null);

  function updateVisibleHits(): void {
    if (!currentScene) { visibleHits = []; visibleMap = new Map(); return; }
    const s = store.get();
    const allVisible = PRESETS[s.presetId].aggregate || s.presetId === 'receipt';
    visibleHits = allVisible ? currentScene.hits.slice() : currentScene.hits.filter((h) => h.t <= currentCutoff);
    visibleMap = new Map();
    for (const h of visibleHits) visibleMap.set(h.key, h);
  }
  function validateFocus(): void {
    if (pinKey !== null && !visibleMap.has(pinKey)) pinKey = null;
    if (previewKey !== null && !visibleMap.has(previewKey)) previewKey = null;
    if (previewKey === null) keyboardFocus = false;
  }

  // ---- visuals: overlay highlight/light and readout ----
  // The artwork is composed inside the bracket frame (top strip to rail + 42px), not the raw
  // viewport; keep camera projection, hit-centre search and readout on the same rect.
  const ART_TOP = 52;
  const ART_BOTTOM_GAP = 42;
  function readRailSpace(): void {
    const v = Number.parseFloat(app.style.getPropertyValue('--rail-space'));
    if (Number.isFinite(v) && v >= 0) railSpacePx = v;
  }
  function artFrame(): { top: number; bottom: number } {
    // The artwork always uses the full canvas. The HUD overlays it instead of refitting the lens
    // on every interface toggle, so opening the HUD never re-composes the piece under the visitor.
    return { top: 0, bottom: engine.getSize().h };
  }
  function updateViewInset(): void {
    if (store.get().phase !== 'piece') { engine.setViewInset(0, 0); return; }
    const f = artFrame();
    engine.setViewInset(f.top, engine.getSize().h - f.bottom);
  }
  function overlayBounds(): { top: number; bottom: number } {
    const h = engine.getSize().h;
    if (!uiOpen) return { top: 0, bottom: h };
    const hudTop = ART_TOP;
    const hudBottom = Math.max(hudTop + 80, h - (railSpacePx + ART_BOTTOM_GAP));
    const f = { top: hudTop, bottom: hudBottom };
    const railTop = rail.root.hidden ? h : Math.min(h, f.bottom + ART_BOTTOM_GAP);
    const stripBottom = boot.strip.getBoundingClientRect().bottom;
    const noticeBottom = notice.el.hidden ? 0 : notice.el.getBoundingClientRect().bottom;
    const top = Math.max(f.top, Math.round(Math.max(stripBottom + 10, noticeBottom + 8)));
    return {
      top,
      bottom: Math.max(top + 40, Math.min(f.bottom, railTop - 10)),
    };
  }
  let nearestKey = '';
  let nearestHit: Hit | null = null;
  function nearestCentre(w: number, h: number): Hit | null {
    // Recompute only when the scene/camera/frame changed: an idle zoomed readout must not scan
    // all visible hits (and project both endpoints of each) on every animation frame.
    const s = store.get();
    const key = `${s.presetId}|${sceneArtIndex}|${s.cutoff}|${s.camera.az},${s.camera.pol},${s.camera.dist}|${engine.getDriftDeg().toFixed(2)}|${w}x${h}|${visibleHits.length}|${railSpacePx}`;
    if (key === nearestKey) return nearestHit;
    nearestKey = key;
    const f = artFrame();
    const cx = w / 2;
    const cy = (f.top + f.bottom) / 2;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const r = coarse ? 40 : 28;
    const r2 = r * r;
    let best: Hit | null = null;
    let bestD2 = Infinity;
    const c: ScreenPoint = { x: cx, y: cy };
    for (const hit of visibleHits) {
      const { d2 } = hitMetrics(hit, projectHit, c);
      if (d2 <= r2 && d2 < bestD2) { bestD2 = d2; best = hit; }
    }
    nearestHit = best;
    return best;
  }
  function updateVisuals(): void {
    const s = store.get();
    if (s.phase !== 'piece' || s.sheet !== null || !uiOpen || !currentScene || !overlayCtx) {
      if (overlaySig !== '' && overlayCtx) {
        overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
        overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
        overlaySig = '';
      }
      readout.hide();
      return;
    }
    const { w, h } = engine.getSize();
    if (!(w > 0 && h > 0)) { readout.hide(); return; }
    const dpr = Math.min(typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1, 2);
    const ow = Math.round(w * dpr);
    const oh = Math.round(h * dpr);
    if (overlay.width !== ow || overlay.height !== oh) {
      overlay.width = ow;
      overlay.height = oh;
      overlaySig = '';
      overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const spatial = s.presetId === 'roads' || s.presetId === 'city';
    const pinHit = hitOf(pinKey);
    const prevHit = hitOf(previewKey);
    const active = resolveFocus(prevHit, pinHit);
    if (travelHead && (!visibleMap.has(travelHead.key) || reduced || s.sheet !== null)) travelHead = null;
    let mark: ActiveMark | null = null;
    if (active) {
      if (active.row) {
        const a = projectShifted([active.row.x0, active.row.y1, 0]);
        const b = projectShifted([active.row.x1, active.row.y1, 0]);
        if (a && b) mark = { a, b, row: true };
      } else {
        const a = projectShifted(active.a);
        const b = active.b ? projectShifted(active.b) : undefined;
        if (a) mark = b ? { a, b } : { a };
      }
    }
    if (mark && mark.b && travelHead && travelHead.key === active?.key && s.presetId === 'roads' && !reduced) {
      const raw = (performance.now() - travelHead.start) / 550;
      if (raw >= 1) {
        travelHead = null;
      } else {
        const e = easeInOutCubic(Math.max(0, raw));
        mark.head = { x: mark.a.x + (mark.b.x - mark.a.x) * e, y: mark.a.y + (mark.b.y - mark.a.y) * e };
      }
    } else if (travelHead && s.presetId !== 'roads') {
      travelHead = null;
    }
    const light = spatial ? null : {
      nx: passive.x, ny: passive.y,
      strength: Math.min(1, Math.hypot(passive.x, passive.y)),
    };
    const sig = `${ow}x${oh}|${mark ? `${mark.a.x.toFixed(2)},${mark.a.y.toFixed(2)},${mark.b ? mark.b.x.toFixed(2) + ',' + mark.b.y.toFixed(2) : ''}${mark.head ? ',' + mark.head.x.toFixed(2) + ',' + mark.head.y.toFixed(2) : ''}${mark.row ? ',r' : ''}` : ''}|${light ? `${light.nx.toFixed(4)},${light.ny.toFixed(4)}` : ''}`;
    if (sig !== overlaySig) {
      overlaySig = sig;
      overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawOverlay(overlayCtx, w, h, mark, light);
    }

    // Readout: pin always; keyboard focus; or close-zoom auto (only without explicit target).
    const zoomOn = s.camera.dist < sceneDefaultCam.dist / 1.6;
    let shownHit: Hit | null = null;
    if (pinHit) shownHit = pinHit;
    else if (prevHit && keyboardFocus) shownHit = prevHit;
    else if (zoomOn && !cineOwned) shownHit = prevHit ?? nearestCentre(w, h);
    if (!shownHit) { readout.hide(); return; }
    const a = projectShifted(shownHit.a);
    const b = shownHit.b ? projectShifted(shownHit.b) : null;
    const anchor = a ? (b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a) : null;
    const ob = overlayBounds();
    const bounds = { w, h, top: ob.top, bottom: ob.bottom };
    const ti = shownHit.tripIndex;
    if (ti !== undefined && s.trips[ti]) {
      const note = s.presetId === 'compass' ? shownHit.text ?? null : null;
      readout.showTrip(PRESETS[s.presetId].readout(s.trips[ti]), anchor, bounds, note);
    } else if (shownHit.text) {
      readout.showText(shownHit.text, anchor, bounds);
    } else {
      readout.hide();
    }
  }

  // ---- field response events ----
  const radiusFor = (touch: boolean): number => (touch ? 24 : 14);
  function wake(): void { engine.requestRender(); }
  function startTravelHead(hit: Hit | null): void {
    const s = store.get();
    if (!hit || s.presetId !== 'roads' || !hit.b || hit.tripIndex === undefined || reduced || s.sheet !== null) {
      travelHead = null;
      return;
    }
    travelHead = { key: hit.key, start: performance.now() };
  }

  /** Visitor takes the camera: commit the autopilot view into the base camera, keep its focus. */
  function claimCameraFromAutopilot(nextCam?: CamState): void {
    if (!cineOwned) return;
    const eff = nextCam ?? engine.getEffectiveCamera();
    const focus = engine.getFocusTarget();
    const zoom = engine.getEffectiveZoom();
    if (driftOn) { driftOn = false; engine.setDrift(false); }
    engine.setAutoCamera({ az: 0, pol: 0, distMul: 1, target: focus, mix: 1, zoomTarget: null });
    engine.lockZoom(zoom);
    engine.setCamera(eff);
    store.dispatch({ type: 'SET_CAMERA', cam: eff });
    cineOwned = false;
    cineResuming = false;
    cineMix = 0;
    if (focus) { cineTarget = focus.slice() as Vec3; cineGoal = focus.slice() as Vec3; cineHasTarget = true; }
    lastCameraControl = performance.now();
    lastContact = lastCameraControl;
  }
  let hoverRaf = 0;
  let hoverPending: { nx: number; ny: number; x: number; y: number } | null | undefined;
  function processHover(p: { nx: number; ny: number; x: number; y: number } | null): void {
    const s = store.get();
    if (s.phase !== 'piece' || s.sheet !== null || gestureActive) return;
    noteContact();
    if (!p) {
      activeHover = null;
      previewKey = null;
      keyboardFocus = false;
      scheduleDriftCheck(); // state is clear now, so the idle timer can be armed
      updateVisuals();
      wake();
      return;
    }
    activeHover = p;
    keyboardFocus = false;
    travelHead = null;
    const hit = pickHit(visibleHits, projectHit, { x: p.x, y: p.y }, 14, Infinity);
    previewKey = hit ? hit.key : null;
    updateVisuals();
    wake();
  }
  const controls = attachControls(glCanvas, {
    getCamera: () => (cineOwned ? engine.getEffectiveCamera() : store.get().camera),
    setCamera: (rawCam, _reason) => {
      if (store.get().phase !== 'piece' || store.get().sheet !== null) return;
      // Phase 1K: cap zoom-out relative to the current form's default framing so dragging/wheel
      // never pulls back into empty void; the scene stays screen-filling.
      const maxOut = Math.max(0.8, sceneDefaultCam.dist * 1.16);
      const cam = { ...rawCam, dist: Math.min(rawCam.dist, maxOut) };
      if (cineOwned) {
        claimCameraFromAutopilot(cam);
        scheduleDriftCheck();
        updateVisuals();
        wake();
        return;
      }
      const deg = driftOn ? engine.getDriftDeg() : 0;
      if (driftOn) { driftOn = false; engine.setDrift(false); }
      lastContact = performance.now();
      lastCameraControl = lastContact;
      store.dispatch({ type: 'SET_CAMERA', cam: deg !== 0 ? { az: cam.az + deg, pol: cam.pol, dist: cam.dist } : cam });
      scheduleDriftCheck(); // pushes the 6 s idle deadline while dragging / inertia runs
      updateVisuals();
      wake();
    },
    isSpatial: () => { const id = store.get().presetId; return id === 'roads' || id === 'city' || id === 'compass'; },
    isReducedMotion: () => reduced,
    onHover: (p) => {
      // Coalesce raw pointermove samples to one pick per animation frame; 1000 Hz mice otherwise
      // run an O(hits) hit test and readout update many times per frame.
      hoverPending = p;
      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        const next = hoverPending;
        hoverPending = undefined;
        if (next === undefined) return;
        processHover(next);
      });
    },
    onDown: (p) => {
      const s = store.get();
      if (s.phase !== 'piece' || s.sheet !== null) return;
      hoverPending = undefined;
      claimCameraFromAutopilot();
      gestureActive = true;
      activeHover = null;
      scanning = { acc: 0, step: 0 };
      travelHead = null;
      noteContact();
      keyboardFocus = false;
      const hit = pickHit(visibleHits, projectHit, { x: p.x, y: p.y }, radiusFor(p.touch), Infinity);
      previewKey = hit ? hit.key : null;
      updateVisuals();
      wake();
    },
    onMove: (p) => {
      const s = store.get();
      if (s.phase !== 'piece' || s.sheet !== null) return;
      noteContact();
      void p;
      wake();
    },
    onScan: (dx, dy) => {
      const s = store.get();
      if (s.phase !== 'piece' || s.sheet !== null || visibleHits.length === 0) return;
      const delta = (s.presetId === 'receipt' ? dy : dx + dy) / 24;
      scanning.acc += delta;
      const step = Math.trunc(scanning.acc);
      if (step === scanning.step) return;
      const dir = step > scanning.step ? 1 : -1;
      scanning.step = step;
      const n = visibleHits.length;
      let idx = previewKey !== null ? visibleHits.findIndex((h) => h.key === previewKey) : -1;
      if (idx < 0) idx = dir > 0 ? 0 : n - 1;
      else idx = (idx + dir + n) % n;
      previewKey = visibleHits[idx].key;
      keyboardFocus = false;
      updateVisuals();
      wake();
    },
    onTap: (p) => {
      const s = store.get();
      if (s.phase !== 'piece' || s.sheet !== null) return;
      noteContact();
      if (!uiOpen) { scheduleDriftCheck(); wake(); return; }
      const hit = pickHit(visibleHits, projectHit, { x: p.x, y: p.y }, radiusFor(p.touch), Infinity);
      pinKey = hit ? hit.key : null;
      previewKey = null;
      keyboardFocus = false;
      startTravelHead(hit);
      scheduleDriftCheck();
      updateVisuals();
      wake();
    },
    onDoubleTap: () => resetView(true),
    onArrow: (dir) => {
      const s = store.get();
      if (s.phase !== 'piece' || s.sheet !== null || !uiOpen) return;
      noteContact();
      const n = visibleHits.length;
      if (n === 0) return;
      let idx = previewKey !== null ? visibleHits.findIndex((h) => h.key === previewKey) : -1;
      if (idx < 0 && pinKey !== null) idx = visibleHits.findIndex((h) => h.key === pinKey);
      if (idx < 0) idx = dir > 0 ? -1 : 0;
      idx = (idx + dir + n) % n;
      previewKey = visibleHits[idx].key;
      keyboardFocus = true;
      updateVisuals();
      wake();
    },
    onEnter: () => {
      const s = store.get();
      if (s.phase !== 'piece' || s.sheet !== null || !uiOpen) return;
      noteContact();
      const hit = hitOf(previewKey) ?? hitOf(pinKey);
      if (!hit) return;
      pinKey = hit.key;
      previewKey = null;
      keyboardFocus = false;
      startTravelHead(hit);
      updateVisuals();
      wake();
    },
    onHome: () => resetView(true),
    onCancel: () => {
      gestureActive = false;
      activeHover = null;
      previewKey = null;
      keyboardFocus = false;
      scanning = { acc: 0, step: 0 };
      lastContact = performance.now();
      scheduleDriftCheck();
      updateVisuals();
      wake();
    },
    onRelease: () => {
      if (store.get().sheet !== null) { gestureActive = false; return; }
      gestureActive = false;
      previewKey = null;
      keyboardFocus = false;
      scanning = { acc: 0, step: 0 };
      lastContact = performance.now();
      scheduleDriftCheck();
      updateVisuals();
      wake();
    },
  });

  function resetView(recenterTilt: boolean): void {
    noteContact();
    controls.clear();
    engine.setDrift(false);
    driftOn = false;
    clearDriftTimer();
    resetFocus();
    activeHover = null;
    gestureActive = false;
    scanning = { acc: 0, step: 0 };
    travelHead = null;
    passive = { x: 0, y: 0 };
    engine.setPassiveShift(0, 0);
    if (tiltState === 'asking') {
      tilt.disable();
    } else if (recenterTilt && (tiltState === 'on' || tiltState === 'calibrating')) {
      tilt.recenter();
    }
    cineOwned = false;
    cineResuming = false;
    cineMix = 0;
    cineHasTarget = false;
    engine.setAutoCamera({ az: 0, pol: 0, distMul: 1 });
    engine.clearZoomOverride();
    store.dispatch({ type: 'SET_CAMERA', cam: sceneDefaultCam });
    engine.setCamera(sceneDefaultCam);
    lastCameraControl = performance.now();
    lastContact = lastCameraControl;
    scheduleDriftCheck();
    updateVisuals();
    wake();
  }

  // ---- scene building / sync ----
  function buildScene(s: AppState, cutoff: number, artIndex = 0, presetId: PresetId = s.presetId): void {
    // Slice-reveal art types build full history and reveal trips in the shader via aTime/uCutoff;
    // aggregate art types (CLOCK) + RECEIPT are cutoff-shaped and rebuild during the first reveal.
    sceneArtIndex = artIndex;
    const sliceReveal = !PRESETS[presetId].aggregate && presetId !== 'receipt';
    currentScene = sceneFor(presetId, s.trips, sliceReveal ? Infinity : cutoff, s.seed, artIndex);
    sceneDefaultCam = cameraOf(currentScene);
    engine.setScene(currentScene);
    engine.setParallaxMode(parallaxModeFor(presetId));
    engine.setCutoff(cutoff);
    if (presetId === 'receipt') {
      receiptBuiltCutoff = cutoff;
      receiptLastBuild = performance.now();
    }
    updateVisibleHits();
    validateFocus();
    updateVisuals();
    engine.requestRender();
  }

  /** Scene-build boundary: a builder throw shows a plain error instead of a dead page. */
  function safeBuildScene(s: AppState, cutoff: number, artIndex = 0, presetId: PresetId = s.presetId): boolean {
    try {
      buildScene(s, cutoff, artIndex, presetId);
      return true;
    } catch {
      store.dispatch({ type: 'FAILED', kind: 'render' });
      return false;
    }
  }


  function viewHint(id: PresetId): string {
    if (id !== 'roads' && id !== 'city' && id !== 'compass') return COPY.hints.fixed;
    const fine = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
    return fine ? COPY.hints.spatialPointer : COPY.hints.spatial;
  }
  function updateRail(s: AppState): void {
    const m = getMeta(s.trips);
    const artLegend = cycleActive || sceneArtIndex === cycleArtIndex ? artMetaAt(currentPresetId, cycleArtIndex).legend : '';
    rail.update(s, { live: cycleActive ? cycleLabel : null, available: m.available, reduced, legend: artLegend || undefined });
    updateArtNav();
    updateViewInset();
    const hintText = viewHint(s.presetId);
    glCanvas.setAttribute('aria-label', `${COPY.canvasAria} ${hintText} · ${COPY.hints.keyboard}`);
  }
  function showViewHint(s: AppState): void {
    rail.showHint(viewHint(s.presetId));
  }

  function enterPiece(s: AppState): void {
    if (bootEntered) return;
    bootEntered = true;
    app.classList.add('is-piece');
    uiOpen = false;
    app.classList.add('is-clean');
    rail.setUiOpen(false);
    rail.setFullscreen(false);
    piece.hidden = false;
    void piece.offsetWidth;
    requestAnimationFrame(() => piece.classList.add('is-on'));
    boot.hide();
    // boot is inert/hidden immediately; move keyboard focus into the piece instead of dropping to body.
    try { glCanvas.focus({ preventScroll: true }); } catch { /* focus is best-effort */ }
    rail.show();
    artNav.show();
    updateArtNav();
    updateViewInset();
    baseNotice = randomSource ? COPY.notices.randomSample : datasetNotice(s.trips, rejectedRows, assumedMiles, distanceEstimated);
    extraNotice = '';
    fallbackNotice = '';
    noticeDismissed = false;
    cycleResetPending = false;
    cycleIncomingFailedAct = -1;
    refreshNotice();
    lastContact = performance.now();
    if (!reduced) beginCycle();
    else {
      engine.setAutoCamera({ az: 0, pol: 0, distMul: 1 });
      engine.setCamera(sceneDefaultCam);
      applyStyle(firstStyleFor(store.get()));
      app.classList.remove('is-playing');
      buildElapsed = buildMs;
      engine.setBuildProgress(1);
    }
    scheduleDriftCheck();
  }

  function suspendForSheet(): void {
    // Suspend transient response under the dialog, but keep a deliberate pin.
    pauseCycle();
    previewKey = null;
    keyboardFocus = false;
    activeHover = null;
    gestureActive = false;
    scanning = { acc: 0, step: 0 };
    travelHead = null;
    // Commit the idle-drift phase into the camera: the artwork does not snap when the sheet
    // opens, and Save image (inside More) keeps the drift position the visitor was looking at.
    stopDrift(true);
    clearDriftTimer();
    controls.clear();
    passive = { x: 0, y: 0 };
    engine.setPassiveShift(0, 0);
    updateVisuals();
    engine.requestRender();
  }

  function sync(s: AppState, prev: AppState | null): void {
    const tripsChanged = !prev || prev.trips !== s.trips;
    const timeframeChanged = !!prev && prev.timeframe !== s.timeframe && prev.allTrips === s.allTrips;
    const presetChanged = !!prev && prev.phase === 'piece' && prev.presetId !== s.presetId;
    const cutoffChanged = !!prev && prev.cutoff !== s.cutoff;
    const cameraChanged = !!prev && prev.camera !== s.camera;
    const ledChanged = !!prev && prev.led !== s.led;
    const sheetChanged = !!prev && prev.sheet !== s.sheet;
    const phaseChanged = !prev || prev.phase !== s.phase;

    if (s.phase === 'piece') {
      const stripMeta = getMeta(s.trips);
      boot.setStripState('piece', `${COPY.strip.prefix} ${s.presetId === 'receipt' ? CHIP_NAMES.receipt : CHIP_NAMES.roads}`, stripMeta.tMin, stripMeta.tMax);
      boot.setBusy(false);
      boot.setError(null);
    } else {
      boot.setStripState('boot', COPY.boot.stripLeft);
      boot.setBusy(s.phase === 'parsing');
      if (prev && prev.phase === 'piece') {
        cycleActive = false;
        cycleResetPending = false;
        cycleIncomingFailedAct = -1;
        clearIncomingPrebuild();
        if (store.get().sound || audio.enabled) {
          soundRequest += 1;
          audio.disable();
          audioAttached = false;
          store.dispatch({ type: 'SET_SOUND', on: false });
        }
        clearReceiptTimer();
        clearDriftTimer();
        resetAudioVisuals();
        controls.clear();
        sheetClosing = false;
        stopDrift(false);
        resetFocus();
        activeHover = null;
        piece.hidden = true;
        piece.classList.remove('is-on');
        if (document.fullscreenElement) exitArtFullscreen();
        rail.hide();
        rail.setUiOpen(false);
        rail.setFullscreen(false);
        artNav.hide();
        artNav.update(false);
        uiOpen = false;
        app.classList.remove('is-clean', 'is-toast');
        bootEntered = false;
        updateViewInset();
        notice.hide();
        boot.show();
        app.classList.remove('is-piece', 'is-playing');
      }
      // Unhide the boot overlay before writing the error, so its polite live region can announce.
      boot.setError(s.phase === 'error' ? (s.errorKind ?? 'unreadable') : null);
      if (s.phase === 'error' && (!prev || prev.phase !== 'error')) {
        boot.root.querySelector<HTMLElement>('#error')?.focus({ preventScroll: true });
      }
    }
    app.dataset.phase = s.phase;
    app.dataset.activeTimeframe = s.timeframe;
    piece.dataset.activeTimeframe = s.timeframe;

    if (tripsChanged) {
      clearIncomingPrebuild();
      updatePacing(s.trips);
      quality.resetWindow();
      clearReceiptTimer();
      clearAggregateTimer();
      aggregateBuiltCutoff = null;
      clearDriftTimer();
      receiptBuiltCutoff = null;
      getMeta(s.trips);
      controls.clear();
      resetFocus();
      activeHover = null;
      gestureActive = false;
      travelHead = null;
      passive = { x: 0, y: 0 };
      engine.setPassiveShift(0, 0);
      lastContact = performance.now();
      if (s.phase === 'piece' && s.trips.length > 0) {
        currentCutoff = s.cutoff;
        const firstRef = refFor(s, 0);
        if (!safeBuildScene(s, s.cutoff, firstRef.artTypeIndex)) return;
        cycleArtIndex = firstRef.artTypeIndex;
        cycleStyle = firstRef.style;
        engine.setCamera(s.camera);
        engine.setLed(s.led);
      }
    }

    if (s.phase === 'piece') {
      if (phaseChanged) enterPiece(s);
      if (presetChanged && !timeframeChanged) {
        clearIncomingPrebuild();
        quality.resetWindow();
        clearReceiptTimer();
        clearAggregateTimer();
        aggregateBuiltCutoff = null;
        clearDriftTimer();
        receiptBuiltCutoff = null;
        controls.clear();
        resetFocus();
        activeHover = null;
        gestureActive = false;
        scanning = { acc: 0, step: 0 };
        travelHead = null;
        passive = { x: 0, y: 0 };
        engine.setPassiveShift(0, 0);
        stopDrift(false);
        driftOn = false;
        lastContact = performance.now();
        currentCutoff = s.cutoff;
        const firstRef = refFor(s, 0);
        if (!safeBuildScene(s, s.cutoff, firstRef.artTypeIndex)) return;
        engine.setCamera(s.camera);
        engine.setLed(s.led);
        engine.setAutoCamera({ az: 0, pol: 0, distMul: 1 });
        cycleElapsed = 0;
        cycleAct = 0;
        cycleIncomingAct = -1;
        cycleArtIndex = firstRef.artTypeIndex;
        cycleStyle = firstRef.style;
        cineOwned = false;
        cineResuming = false;
        cineMix = 0;
        cineHasTarget = false;
        if (!reduced) {
          beginCycle();
          if (s.sound && audio.enabled) startAudioStream(s, 0, 0, 1400);
        } else {
          cycleActive = false;
          app.classList.remove('is-playing');
          engine.setAutoCamera({ az: 0, pol: 0, distMul: 1 });
          engine.setCamera(sceneDefaultCam);
          applyStyle(firstStyleFor(store.get()));
          buildElapsed = buildMs;
          engine.setBuildProgress(1);
        }
        updateVisuals();
        showViewHint(s);
        scheduleDriftCheck();
      } else if (cutoffChanged && !tripsChanged) {
        currentCutoff = s.cutoff;
        if (currentScene) {
          const revealMeta = getMeta(s.trips);
          const revealSpan = Math.max(1, revealMeta.tMax - revealMeta.tMin);
          const atFull = s.cutoff >= revealMeta.tMax - 0.5;
          if (s.presetId === 'receipt') {
            const stepDone = receiptBuiltCutoff === null || atFull
              || Math.abs(s.cutoff - receiptBuiltCutoff) >= revealSpan * 0.12;
            if (stepDone && (receiptBuiltCutoff === null || crossesTrip(s.trips, receiptBuiltCutoff, s.cutoff))) scheduleReceiptBuild();
            else { updateVisibleHits(); validateFocus(); updateVisuals(); }
          } else if (PRESETS[s.presetId].aggregate) {
            // Aggregate geometry is cutoff-shaped, so it rebuilds during the act-0 reveal. Quantise
            // to 25% steps (always rebuilding at full history) so the ~9 s reveal does ~4 rebuilds
            // instead of ~10 while the cutoff/reveal animation stays per-frame and deterministic.
            const stepDone = aggregateRevealDue(s.cutoff, aggregateBuiltCutoff, revealMeta.tMax, revealSpan);
            if (stepDone && (aggregateBuiltCutoff === null || crossesTrip(s.trips, aggregateBuiltCutoff, s.cutoff))) {
              scheduleAggregateBuild();
            } else {
              updateVisibleHits();
              validateFocus();
              updateVisuals();
              engine.requestRender();
            }
          } else {
            engine.setCutoff(s.cutoff);
            updateVisibleHits();
            validateFocus();
            updateVisuals();
            engine.requestRender();
          }
        }
      }
      if (timeframeChanged) {
        // The filtered set is a new programme: restart from act 0 and reframe the new first work.
        clearIncomingPrebuild();
        cycleElapsed = 0;
        cycleAct = 0;
        cycleIncomingAct = -1;
        cycleIncomingFailedAct = -1;
        cycleResetPending = false;
        currentCutoff = s.cutoff;
        stopDrift(false);
        driftOn = false;
        engine.setAutoCamera({ az: 0, pol: 0, distMul: 1 });
        engine.clearZoomOverride();
        cineOwned = false;
        cineResuming = false;
        cineMix = 0;
        cineHasTarget = false;
        // Keep file-level skipped-row warnings; rebuild per-range counts and missing-field notes
        // from the active subset so "Loaded N" never describes the previous range.
        const nextBase = randomSource
          ? COPY.notices.randomSample
          : datasetNotice(s.trips, rejectedRows, assumedMiles, distanceEstimated, 'this timeframe');
        if (nextBase !== baseNotice) {
          baseNotice = nextBase;
          noticeDismissed = false;
        }
        const prevPreset = prev ? prev.presetId : s.presetId;
        // Only a view the new active set cannot draw is a fallback; restoring a remembered
        // view when returning to a wider range is not.
        const fellBack = prevPreset !== s.presetId && !getMeta(s.trips).available[prevPreset];
        fallbackNotice = fellBack
          ? COPY.timeframe.fallback(CHIP_NAMES[prevPreset] ?? prevPreset, CHIP_NAMES[s.presetId] ?? s.presetId)
          : '';
        extraNotice = fallbackNotice;
        refreshNotice();
        resetAudioVisuals();
        if (reduced) {
          cycleActive = false;
          app.classList.remove('is-playing');
          engine.setCamera(sceneDefaultCam);
          const stillStyle = firstStyleFor(store.get());
          cycleArtIndex = refFor(store.get(), 0).artTypeIndex;
          cycleStyle = stillStyle;
          cycleLabel = actLabel(artMetaAt(s.presetId, cycleArtIndex).name, stillStyle);
          applyStyle(stillStyle);
          buildElapsed = buildMs;
          engine.setBuildProgress(1);
          cycleResetPending = s.sheet !== null;
        } else if (s.sheet !== null) {
          // Keep the open sheet and its paused artwork: act 0 of the new programme starts on close.
          cycleActive = false;
          app.classList.remove('is-playing');
          cycleResetPending = true;
        } else {
          beginCycle();
          if (cycleActive && s.sound && audio.enabled) startAudioStream(s, 0, 0, 1400);
        }
        if (sheet.isOpen()) sheet.refresh();
        if (fellBack) showViewHint(s);
        updateVisuals();
      }
      if (cameraChanged && !presetChanged && !tripsChanged && currentScene) {
        engine.setCamera(s.camera);
        updateVisuals();
      }
      if (ledChanged) {
        engine.setLed(s.led);
        if (sheet.isOpen()) sheet.refresh();
      }
      if (sheetChanged) {
        if (s.sheet) {
          suspendForSheet();
          if (sheet.name() !== s.sheet) sheet.open(s.sheet);
          else sheet.refresh();
          refreshNotice();
        } else {
          if (sheet.isOpen()) sheet.close();
          sheetClosing = false;
          lastContact = performance.now();
          refreshNotice();
          if (!reduced && s.phase === 'piece' && s.trips.length > 0 && !cycleActive) {
            if (cycleResetPending) {
              beginCycle();
              if (cycleActive && s.sound && audio.enabled) startAudioStream(s, 0, 0, 1400);
            } else {
              cycleActive = true;
              app.classList.add('is-playing');
              if (s.sound && audio.enabled) startAudioStream(s, cycleFrame.act, cycleFrame.localMs, 1200);
            }
          }
          scheduleDriftCheck();
          updateVisuals();
          engine.requestRender();
        }
      }
    } else {
      if (sheetChanged) {
        if (s.sheet) {
          if (sheet.name() !== s.sheet) sheet.open(s.sheet);
          else sheet.refresh();
        } else if (sheet.isOpen()) {
          sheet.close();
        }
      }
    }
    updateRail(s);
  }

  // ---- audio-reactive beat style shifts: notes/braams flip palette/glyph/texture on accents ----
  function onAudioBeat(now: number, flux: number, s: AppState): void {
    if (!cycleActive || reduced || s.sheet !== null || !soundLiveNow) return;
    if (cycleFrame.cross > 0.05 || cycleFrame.incomingAct !== null) return;
    if (flux < 0.075) return;
    if (now - lastBeatStyleAt < 4200) return;
    let next = cycleStyle;
    const works = worksFor(s);
    const assigned = works ? works.filter((w) => w.artIndex === cycleArtIndex).map((w) => w.style) : [];
    for (let k = 0; k < Math.max(assigned.length, 6); k++) {
      const cand = assigned.length ? assigned[(beatCount + k) % assigned.length] : styleForAct(100003 + cycleAct * 131 + beatCount * 17 + k, s.seed);
      const diff = (cand.accent !== cycleStyle.accent ? 1 : 0) + (cand.ink !== cycleStyle.ink ? 1 : 0)
        + (cand.glyph !== cycleStyle.glyph ? 1 : 0) + (cand.texture !== cycleStyle.texture ? 1 : 0);
      next = cand;
      if (diff >= 2) break;
    }
    cycleStyle = next;
    engine.setStyle(styleInput(next));
    paintStyleChrome(next);
    cycleLabel = actLabel(artMetaAt(s.presetId, cycleArtIndex).name, next);
    updateRail(s);
    lastBeatStyleAt = now;
    engine.requestRender();
  }
  let soundLiveNow = false;

  // ---- cinematic autopilot: close-up flights from point to point when the visitor is idle ----
  function camRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let r = Math.imul(a ^ (a >>> 15), 1 | a);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Per-act camera score: tracking leads, with seeded supporting shots cut in between. */
  function buildCamSchedule(seed: number, actOrdinal: number, preset: string, actDur: number): CamShot[] {
    let h = (seed * 2654435761) >>> 0;
    for (let i = 0; i < preset.length; i++) h = (Math.imul(h, 31) + preset.charCodeAt(i)) >>> 0;
    h = (h + Math.imul(actOrdinal + 1, 40503)) >>> 0;
    const rng = camRandom(h);
    const others: CamMove[] = ['orbit', 'pan', 'tilt', 'roll', 'dolly', 'truck', 'pedestal', 'crane'];
    const shots: CamShot[] = [];
    // Stretch the score to the act length chosen for this export's data volume: short acts get
    // a lean tracking-plus-one-move pass, long acts get several supporting shots.
    const durSec = Math.max(4, Number.isFinite(actDur) ? actDur : ACT_MS / 1000);
    const scale = Math.max(0.45, durSec / 16);
    const total = durSec + 0.3;
    let t = 0;
    const track = (dur: number) => {
      const d = Math.max(0.9, Math.min(dur, total - t));
      if (d <= 0.05) return;
      shots.push({ kind: 'track', start: t, dur: d, dir: 1, dir2: 1, amp: 1 });
      t += d;
    };
    track(Math.max(1.5, (2.9 + rng() * 1.5) * scale));
    let last = '';
    while (t < durSec * 0.9) {
      let k = others[Math.floor(rng() * others.length)];
      if (k === last) k = others[(others.indexOf(k) + 1 + Math.floor(rng() * 3)) % others.length];
      last = k;
      let dur = Math.max(0.9, (1.5 + rng() * 1.15) * scale);
      if (t + dur > total - 0.5) dur = Math.max(0.75, total - 0.5 - t);
      if (t + dur > total) break;
      shots.push({ kind: k, start: t, dur, dir: rng() < 0.5 ? -1 : 1, dir2: rng() < 0.5 ? -1 : 1, amp: 0.78 + rng() * 0.44 });
      t += dur;
      if (t >= durSec * 0.9) break;
      track(Math.max(1.1, (2.5 + rng() * 1.9) * scale));
    }
    return shots;
  }

  /** Smoothed focus point: the centroid of the small band of geometry being built right now.
   *  Sampling a band (rather than one vertex) stops the camera chasing every single point. */
  function buildHeadAt(scene: PresetScene | null, progress: number): Vec3 | null {
    if (!scene) return null;
    const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
    let bestKind = '';
    let bestScore = -1;
    let bestN = 0;
    if (scene.lines && scene.lines.bright.length > 0) { bestKind = 'line'; bestScore = scene.lines.bright.length; bestN = scene.lines.bright.length; }
    if (scene.points && scene.points.bright.length > 0) {
      const n = scene.points.bright.length;
      if (n * 0.55 > bestScore) { bestKind = 'point'; bestScore = n * 0.55; bestN = n; }
    }
    if (scene.glyphs && scene.glyphs.chars.length > 0) {
      const n = scene.glyphs.chars.length / 6;
      if (n * 1.2 > bestScore) { bestKind = 'glyph'; bestScore = n * 1.2; bestN = n; }
    }
    if (!bestKind || bestN <= 0) return null;
    const at = (i: number): Vec3 => {
      if (bestKind === 'line') { const e = scene.lines!.ends; return [e[i * 6 + 3], e[i * 6 + 4], e[i * 6 + 5]]; }
      if (bestKind === 'point') { const a = scene.points!.positions; return [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]; }
      const a = scene.glyphs!.centers; return [a[i * 18], a[i * 18 + 1], a[i * 18 + 2]];
    };
    // Bias the band behind the front so the focus is always on geometry already on screen,
    // never on a midpoint between two clusters where nothing has been drawn yet.
    // Look across the recently generated slice of the build and aim at its densest local
    // cluster: the camera follows the living edge of the artwork (flowers, junctions, glyph
    // knots) rather than a lone stem tip travelling through empty space.
    const lo = Math.max(0, Math.floor((p - 0.22) * (bestN - 1)));
    const hi = Math.min(bestN - 1, Math.floor(p * (bestN - 1)));
    const count = Math.min(72, hi - lo + 1);
    if (count <= 0) return null;
    const px: number[] = [], py: number[] = [], pz: number[] = [];
    for (let k = 0; k < count; k++) {
      const i = count <= 1 ? lo : lo + Math.floor((k * (hi - lo)) / (count - 1));
      const q = at(i);
      px.push(q[0]); py.push(q[1]); pz.push(q[2]);
    }
    const R2 = 0.07;
    let bestIdx = 0, bestDense = -1;
    for (let i = 0; i < count; i++) {
      let score = 0;
      for (let j = 0; j < count; j++) {
        const dx = px[i] - px[j], dy = py[i] - py[j], dz = pz[i] - pz[j];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < R2) score += 1 - d2 / R2;
      }
      if (score > bestDense) { bestDense = score; bestIdx = i; }
    }
    let x = 0, y = 0, z = 0, used = 0;
    for (let j = 0; j < count; j++) {
      const dx = px[bestIdx] - px[j], dy = py[bestIdx] - py[j], dz = pz[bestIdx] - pz[j];
      if (dx * dx + dy * dy + dz * dz < R2) { x += px[j]; y += py[j]; z += pz[j]; used++; }
    }
    return [x / used, y / used, z / used];
  }

  function updateCinematic(now: number, dt: number, s: AppState): void {
    // FIELD LOG (receipt) is a flat specimen card: no cinematic orbit, shots, drift, push-in
    // or focus travel — it stays straight-on and shows the whole card, as designed.
    if (s.presetId === 'receipt') {
      engine.setAutoCamera({ az: 0, pol: 0, distMul: 1, target: null, mix: 0, zoomTarget: null });
      return;
    }
    if (!cycleActive || reduced || s.sheet !== null || s.phase !== 'piece') return;
    if (!cineOwned) {
      if (gestureActive) return;
      if (now - lastCameraControl < AUTOPILOT_IDLE_MS) return;
      if (!cineHasTarget && currentScene) freshCine(currentScene, cycleStyle, s.presetId, false);
      cineOwned = true;
      cineResuming = true;
      cineMix = 0.001;
    }
    const actOrdinal = cycleFrame.incomingAct ?? cycleFrame.act;
    const key = `${actOrdinal}|${s.presetId}|${s.seed}`;
    if (key !== camMoveKey) {
      camMoveKey = key;
      camMoveTime = 0;
      camNextRetarget = 0;
      camSchedule = buildCamSchedule(s.seed, actOrdinal, s.presetId, actMs / 1000);
    } else {
      camMoveTime += dt / 1000;
    }
    // Cinematic tracking: the camera does not chase every generated vertex. It picks a new
    // focus from a band of freshly built geometry every ~0.6 s (skipping anything too fast),
    // then a critically damped spring with a speed cap glides the aim point there.
    const building = buildElapsed < buildMs;
    // Hold the outgoing artwork's focus through the pre-boundary dissolve, and give the incoming
    // act a short grace period after the boundary before retargeting. This stops the camera from
    // drifting toward not-yet-visible geometry just before an act or art-type change.
    const preBoundary = cycleFrame.incomingAct !== null;
    const holdOutgoing = preBoundary || buildElapsed < Math.min(900, buildMs * 0.15);
    const needHead = !holdOutgoing && (!cineHasTarget || camMoveTime >= camNextRetarget);
    const head = needHead ? buildHeadAt(currentScene, building ? buildElapsed / buildMs + 0.012 : 1) : null;
    if (head) {
      if (!cineHasTarget) {
        cineTarget = head.slice() as Vec3;
        cineGoal = head.slice() as Vec3;
        cineVel = [0, 0, 0];
        cineHasTarget = true;
        camNextRetarget = camMoveTime + 0.7;
      } else {
        if (camMoveTime >= camNextRetarget) {
          const dx = head[0] - cineGoal[0], dy = head[1] - cineGoal[1], dz = head[2] - cineGoal[2];
          if (dx * dx + dy * dy + dz * dz > 0.0009) cineGoal = head.slice() as Vec3;
          camNextRetarget = camMoveTime + (building ? 0.62 : 1.8);
        }
        const omega = building ? 2.35 : 1.05;
        const dtc = Math.min(Math.max(dt, 0), 0.04);
        const steps = Math.max(1, Math.ceil(dtc / 0.016));
        const h = dtc / steps;
        for (let step = 0; step < steps; step++) {
          for (let a = 0; a < 3; a++) {
            const accel = omega * omega * (cineGoal[a] - cineTarget[a]) - 2 * omega * cineVel[a];
            cineVel[a] += accel * h;
            cineTarget[a] += cineVel[a] * h;
          }
          const sp = Math.hypot(cineVel[0], cineVel[1], cineVel[2]);
          const maxV = building ? 0.78 : 0.24;
          if (sp > maxV) {
            const k = maxV / sp;
            cineVel = [cineVel[0] * k, cineVel[1] * k, cineVel[2] * k];
          }
        }
      }
    }
    if (cineResuming) {
      cineMix = Math.min(1, cineMix + dt / 1500);
      if (cineMix >= 1) { cineMix = 1; cineResuming = false; }
    }
    let shot: CamShot | null = null;
    for (const seg of camSchedule) {
      if (camMoveTime >= seg.start && camMoveTime < seg.start + seg.dur) { shot = seg; break; }
    }
    let env = 0;
    if (shot && shot.kind !== 'track') {
      const u = Math.max(0, Math.min(1, (camMoveTime - shot.start) / shot.dur));
      const e = u * u * (3 - 2 * u);
      env = Math.sin(Math.PI * u) * (0.55 + 0.45 * e);
    }
    const orbit = cinematics(0, now / 1000, 0);
    let az = orbit.az, pol = orbit.pol;
    let distMul = orbit.distMul, zoom = orbit.zoom;
    let roll = 0, truck = 0, pedestal = 0, dolly = 0;
    if (shot && env > 0) {
      const d = shot.dir * shot.amp * env;
      const d2 = shot.dir2 * shot.amp * env;
      switch (shot.kind) {
        case 'orbit':
          az += 108 * d; pol += 9 * d2; zoom *= 1 - 0.07 * env; break;
        case 'pan':
          az += 27 * d; pol += 3.5 * d2; break;
        case 'tilt':
          pol += 15 * d; az += 6 * d2; break;
        case 'roll':
          roll += 12 * d; az += 8 * d2; break;
        case 'dolly':
          zoom *= 1 + 0.32 * d; break;
        case 'truck':
          truck += 0.22 * d; az += 5 * d2; break;
        case 'pedestal':
          pedestal += 0.19 * d; pol -= 4 * d; break;
        case 'crane':
          pedestal += 0.27 * d; dolly -= 0.14 * d; pol += 7 * d; az += 10 * d2; break;
      }
    }
    // While the focus is travelling between clusters, ease the lens wider so the camera never
    // stares into empty space mid-pan; it pushes back in once the new focus settles.
    const gap = Math.hypot(cineGoal[0] - cineTarget[0], cineGoal[1] - cineTarget[1], cineGoal[2] - cineTarget[2]);
    const travel = Math.max(0, Math.min(1, gap / 0.55));
    zoom *= 1 - 0.52 * travel;
    engine.setAutoCamera({ az, pol, distMul, target: cineTarget, mix: cineMix, zoomTarget: zoom, roll, truck, pedestal, dolly });
  }

  // ---- engine frame loop: passive response, overlay, readout, drift gate ----
  engine.setFrameHandler((now: number, dt: number) => {
    const s = store.get();
    if (s.phase !== 'piece') return;
    quality.frame(dt);
    const suspended = s.sheet !== null;
    if (cycleActive && !reduced && !suspended && s.phase === 'piece') {
      const meta = getMeta(s.trips);
      cycleElapsed += dt;
      cycleFrame = cycleAt(cycleElapsed, meta.tMin, meta.tMax, artMetaCount(s.presetId), s.seed, actMs, worksFor(s));
      applyCycleFrame(cycleFrame, s);
      if (buildElapsed < buildMs) {
        buildElapsed = Math.min(buildMs, buildElapsed + dt);
        engine.setBuildProgress(buildElapsed / buildMs);
      }
      updateCinematic(now, dt, s);
    }
    const spatial = s.presetId === 'roads' || s.presetId === 'city';
    let target: Shift = { x: 0, y: 0 };
    if (!gestureActive && !suspended && !reduced) {
      if (activeHover) {
        target = spatial ? { x: activeHover.nx * 12, y: activeHover.ny * 12 } : { x: activeHover.nx, y: activeHover.ny };
      } else if (tiltState === 'on' || tiltState === 'calibrating') {
        const tv = tilt.getOffset();
        target = spatial ? { x: tv.x * 12, y: tv.y * 12 } : { x: tv.x, y: tv.y };
      }
    }
    if (!gestureActive) passive = smoothShift(passive, target, dt);
    engine.setPassiveShift(spatial ? passive.x : 0, spatial ? passive.y : 0);
    updateVisuals();

    const soundLive = s.sound && audio.enabled && !reduced && !suspended;
    soundLiveNow = soundLive;
    if (soundLive) {
      appendAudioStream(s);
      try { audioReactive = audio.readReactive(dt / 1000); } catch { audioReactive = { level: 0, bass: 0, high: 0 }; }
      // Onset detector on the smoothed analyser bands: any sharp rise is treated as a beat.
      const fl = Math.max(0, audioReactive.level - reactPrev.level);
      const fb = Math.max(0, audioReactive.bass - reactPrev.bass);
      const fh = Math.max(0, audioReactive.high - reactPrev.high);
      const flux = fl * 1.0 + fb * 1.6 + fh * 0.9;
      beatPulse *= Math.exp(-dt / 235);
      if (beatPulse < 0.004) beatPulse = 0;
      if (flux > 0.042 && now - lastBeatAt > 170) {
        beatPulse = Math.min(1, Math.max(beatPulse, 0.55 + flux * 2.1));
        lastBeatAt = now;
        beatCount++;
        onAudioBeat(now, flux, s);
      }
      reactPrev = { level: audioReactive.level, bass: audioReactive.bass, high: audioReactive.high };
    } else {
      reactPrev = { level: 0, bass: 0, high: 0 };
      beatPulse = 0;
      if (audioReactive.level !== 0 || audioReactive.bass !== 0 || audioReactive.high !== 0) {
        audioReactive = { level: 0, bass: 0, high: 0 };
      }
    }
    const snapReactive = (v: number): number => {
      if (!Number.isFinite(v)) return 0;
      const c = Math.max(0, Math.min(1, v));
      return c <= 0.002 ? 0 : c;
    };
    const reactLevel = soundLive ? snapReactive(audioReactive.level) : 0;
    const reactBass = soundLive ? snapReactive(audioReactive.bass) : 0;
    const reactHigh = soundLive ? snapReactive(audioReactive.high) : 0;
    const reactBeat = soundLive ? snapReactive(beatPulse) : 0;
    engine.setAudioReactive(reactLevel, reactBass, reactHigh, reactBeat);
    engine.setPostAudio(reactLevel, reactBass, reactHigh, reactBeat);
    const veil = Math.min(0.88, reactLevel * 0.34 + reactBass * 0.52 + reactHigh * 0.12 + reactBeat * 0.42);
    const veilText = veil === 0 ? '0' : veil.toFixed(3);
    if (audioVeil.style.opacity !== veilText) audioVeil.style.opacity = veilText;
    const veilScale = 1 + reactBass * 0.07 + reactBeat * 0.11;
    const veilTransform = `scale(${veilScale.toFixed(3)})`;
    if (audioVeil.style.transform !== veilTransform) audioVeil.style.transform = veilTransform;
    const wall = performance.now();
    if (!driftOn && canDrift(wall)) { clearDriftTimer(); engine.setDrift(true); driftOn = true; }
    else if (driftOn && !canDrift(wall)) { stopDrift(true); scheduleDriftCheck(); }
    void now;

    const unsettled = !gestureActive && !shiftSettled(passive, target);
    const tiltLive = tiltState === 'on' && !reduced && !suspended;
    const headLive = travelHead !== null && !reduced && !suspended;
    if (cycleActive || unsettled || tiltLive || headLive) engine.requestRender();
    if (soundLive && (reactLevel > 0 || reactBass > 0)) engine.requestRender();
  });

  // A partial frame-time window must not carry across a hidden tab (engine pauses rAF there).
  const onVisibilityChange = (): void => {
    quality.resetWindow();
    if (document.hidden) {
      // Pause the loop and score together; rAF stops while hidden, so resume from the same frame.
      if (cycleActive) pauseCycle();
      resetAudioVisuals();
    } else {
      const cur = store.get();
      if (!reduced && cur.phase === 'piece' && cur.sheet === null && !cycleActive && cur.trips.length > 0) {
        cycleActive = true;
        app.classList.add('is-playing');
        if (cur.sound && audio.enabled) startAudioStream(cur, cycleFrame.act, cycleFrame.localMs, 1200);
      }
      engine.requestRender();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  // ---- reduced motion ----
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const onReducedChange = (): void => {
    reduced = mq ? mq.matches : false;
    engine.setPostReducedMotion(reduced);
    quality.resetWindow();
    if (reduced) {
      clearIncomingPrebuild();
      cycleActive = false;
      app.classList.remove('is-playing');
      cineOwned = false;
      cineResuming = false;
      cineMix = 0;
      cineHasTarget = false;
      engine.setAutoCamera({ az: 0, pol: 0, distMul: 1 });
      engine.clearZoomOverride();
      const rs = store.get();
      const firstStyle = firstStyleFor(rs);
      if (rs.phase === 'piece') {
        const m = getMeta(rs.trips);
        if (rs.cutoff !== m.tMax) store.dispatch({ type: 'SET_CUTOFF', ms: m.tMax });
        // Put the engine back on act 0's scene so the reduced still matches its label, legend and
        // the style later exports would use; otherwise a later act's geometry stays frozen onscreen.
        const firstRef = refFor(rs, 0);
        if (!currentScene || sceneArtIndex !== firstRef.artTypeIndex) {
          safeBuildScene(store.get(), m.tMax, firstRef.artTypeIndex);
        }
        cycleArtIndex = firstRef.artTypeIndex;
        cycleStyle = firstStyle;
        cycleLabel = actLabel(artMetaAt(rs.presetId, firstRef.artTypeIndex).name, firstStyle);
        cycleElapsed = 0;
        cycleAct = 0;
        cycleIncomingAct = -1;
        cycleIncomingFailedAct = -1;
        cycleResetPending = true;
        paintStyleChrome(firstStyle);
      }
      applyStyle(firstStyle);
      buildElapsed = buildMs;
      engine.setBuildProgress(1);
      flushReceipt();
      flushAggregate();
      // Stop any running score and clear SOUND ON: sound-reactive art is off under reduced motion.
      if (store.get().sound) {
        soundRequest += 1;
        audio.disable();
        store.dispatch({ type: 'SET_SOUND', on: false });
      }
      if (tiltState === 'on' || tiltState === 'calibrating' || tiltState === 'asking') tilt.disable();
      if (driftOn) stopDrift(true);
      engine.setDrift(false);
      driftOn = false;
      resetAudioVisuals();
      clearDriftTimer();
      activeHover = null;
      previewKey = null;
      keyboardFocus = false;
      gestureActive = false;
      passive = { x: 0, y: 0 };
      engine.setPassiveShift(0, 0);
      updateRail(store.get());
    } else {
      lastContact = performance.now();
      if (store.get().phase === 'piece') {
        if (!sheet.isOpen()) beginCycle();
        else cycleResetPending = true;
      }
      scheduleDriftCheck();
    }
    if (sheet.isOpen()) sheet.refresh();
    updateVisuals();
    engine.requestRender();
  };
  if (mq) {
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onReducedChange);
    else if (typeof (mq as unknown as { addListener?: (fn: () => void) => void }).addListener === 'function') {
      (mq as unknown as { addListener: (fn: () => void) => void }).addListener(onReducedChange);
    }
  }

  // ---- attach state ----
  store.subscribe((s) => {
    const p = prevState;
    prevState = s;
    sync(s, p);
  });
  if (sharedDamaged) {
    store.dispatch({ type: 'FAILED', kind: 'damaged' });
  } else if (shared) {
    // Shared-link boot restores the piece immediately after the lazy geometry chunk arrives.
    void loadArtBuilders().then(() => {
      store.dispatch({
        type: 'RESTORE', trips: shared.trips, presetId: shared.presetId,
        camera: shared.camera, cutoff: shared.cutoff,
      });
    }).catch(() => {
      store.dispatch({ type: 'FAILED', kind: 'render' });
    });
  } else {
    prevState = store.get();
    sync(store.get(), null);
    boot.startIntro();
  }
}
