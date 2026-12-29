/**
 * ALL user-facing copy for TRIPFIELD. UI modules interpolate these strings; do not hardcode prose
 * elsewhere. F.3 contract strings (errors, Share/About sheets, notices) are checked by tests.
 * See docs/ART_GUIDE.md §E and docs/ARCHITECTURE.md.
 */
/** Every F.3 string in one place. No copy literals in UI modules. */
const INTRO_PRIVACY = 'Your trip file stays on this device. No accounts or cookies. Only cookieless Cloudflare page analytics, never your trip data.';
const INTRO_GALLERY = [
  'TRIPFIELD',
  'Generative artwork, real time, dimensions variable.',
  '',
  'A city is a habitat built from movement. TRIPFIELD begins with the record of that movement, the rides that carry us between home, work, night and elsewhere, and returns them to the living world. Every trip is a line drawn through geography and time. An origin, a destination, a distance, a direction, a fare. Here those lines put down roots. Places flower into canopy. Bearings lean with the sun. Repeated journeys accumulate like growth rings.',
  '',
  'This is a work about the entanglement of nature, travel and technology. Mapping apps and fare systems turn the world into routes, zones and prices; botany and ecology describe it as canopy, habitat, season and succession. TRIPFIELD holds these vocabularies together and asks what each reveals about the other. The result is less a picture of data than a new geography, one in which the ordinary act of getting from one place to another becomes migration, metabolism and territorial imprint. Its interest lies in that double vision. The journey is never only a journey. It is also a way of belonging to the land, and of remaking it.',
].join('\n');
const INTRO_FLOWER = String.raw`                    + +
                 .+*# #*+.
                .+**###**+.
               .+**#####**+.
              .++**#####**++.
              .++**#####**++.
    .++++++... .++**###**++. ...++++++.
 +*********+++. .++*###*++. .+++*********+
*# #######****++. .+*#*+. .++****####### #*
.+**##########**+.  +#+  .+**##########**+.
 .+*****#########*+  #  +*#########*****+.
   .+++********+++.     .+++********+++.
     ...+++...    .** **.    ...+++...
          ...+++**#*. .*#**+++...
        ..+++**###*+. .+*###**+++..
       .++***#####*+. .+*#####***++.
      .++***#####**+. .+**#####***++.
      .+**#####***++. .++***#####**+.
       +*#####***++.   .++***#####*+
       +*###***++..     ..++***###*+
         **++..             ..++**`;

export const COPY = {
  app: { name: 'TRIPFIELD', version: __APP_VERSION__ },
  links: {
    elsewhere: 'Instagram and GitHub',
    open: '↗',
    instagram: { label: 'Instagram', meta: '@sciberrasluke', url: 'https://www.instagram.com/sciberrasluke/' },
    github: { label: 'GitHub', meta: 'Source code', url: 'https://github.com/Sciberrasluke/tripfield' },
  },
  boot: {
    stripLeft: '',
    waiting: 'WAITING FOR FILE',
    cta: 'Choose your ride export (.zip)',
    formatNote: 'Uber and Bolt exports only.',
    random: 'Use randomly generated data',
    reading: 'Reading…',
    generating: 'GENERATING SAMPLE',
    generatingShort: 'Generating…',
    howto: 'Where do I get my export?',
    brand: 'TRIPFIELD',
    byline: 'BY LUKE SCIBERRAS',
    introVersion: `v${__APP_VERSION__} BETA`,
    skipIntro: 'Skip intro',
    loading: 'Loading',
    readingExport: 'READING EXPORT',
    introParts: [INTRO_PRIVACY, INTRO_GALLERY, INTRO_FLOWER],
    legal: [
      INTRO_PRIVACY,
      "Independent personal artwork. Not affiliated with, endorsed by or sponsored by Uber Technologies, Inc. or Bolt. Uber and Bolt are trademarks of their respective owners. Use of their exports remains subject to their provider's terms.",
      'Provided as-is, without warranty; use at your own discretion. Artwork and code © 2026 Luke Sciberras.',
    ],
  },
  errors: {
    empty: 'That file is empty. Choose an Uber or Bolt ZIP, or the trips CSV inside it.',
    unsupported: "That file type isn't supported. Choose an Uber or Bolt ZIP, or the trips CSV inside it.",
    'too-big': 'That export is too large to open in the browser. Choose just the trips CSV, or try on a computer.',
    corrupt: "That ZIP looks damaged, incomplete or protected. Download it again, or choose the CSV inside it.",
    'not-uber': "We couldn't find Uber or Bolt trips in that file. Only Uber and Bolt exports are accepted.",
    'no-trips': 'No trips found in that file. Request a fresh export from Uber or Bolt.',
    'no-usable-trips': 'We found a trips table, but none of its rows had a usable date. Request a fresh export from Uber or Bolt.',
    unreadable: "We couldn't read that file. Try the ZIP or CSV again.",
    damaged: 'That link is damaged or from a newer version. Open a fresh export instead.',
    webgl: "The artwork couldn't start here. WebGL is unavailable or was interrupted. Try an up-to-date browser, or reload.",
    render: 'Something went wrong while drawing that export. Try the file again, or reload the page.',
  },
  unavailable: {
    roads: 'Needs pickup and drop-off coordinates',
    city: 'Needs pickup coordinates',
    compass: 'Needs coordinates and distance',
    clock: 'Needs distance data',
    odo: 'Needs distance data',
    receipt: '',
  },
  notices: {
    dismiss: 'Dismiss notice',
    randomSample: 'Randomly generated sample trips, not your ride data. Nothing was read from your device or uploaded.',
    assumedMiles: 'Distance unit not stated, read as miles',
    estimatedDistance: 'Distances estimated from pickup and drop-off coordinates',
    multiCurrency: (n: number) => `${n} currencies, never converted`,
    services: (n: number, list: string) => `${n} services: ${list}`,
    manyServices: (n: number) => `${n} services`,
    skippedRows: (n: number) => `${n} row${n === 1 ? '' : 's'} had no usable date and ${n === 1 ? 'was' : 'were'} skipped`,
    allCancelled: (n: number) => `All ${n} ride${n === 1 ? '' : 's'} ${n === 1 ? 'was a cancelled request' : 'were cancelled requests'}`,
    fewTrips: (n: number, scope = 'this export') => `Only ${n} ride${n === 1 ? '' : 's'} in ${scope}. Some views will look sparse`,
    noPickup: 'No pickup coordinates. ROOTS, CANOPY and HELIOTROPE are off',
    noRoutes: 'No complete pickup-to-drop-off routes. ROOTS and HELIOTROPE are off',
    noDistance: 'No distances. HELIOTROPE, BLOOMCLOCK and RINGS are off',
    zeroDistance: 'Distances are zero on every ride. BLOOMCLOCK and RINGS are off',
    noFare: (scope = 'this export') => `No fares in ${scope}`,
    noDropoff: (scope = 'this export') => `No drop-off times in ${scope}`,
    partial: (total: number, items: string[]) => `Loaded ${total} trips. Missing fields stay as gaps: ${items.join(', ')}`,
    withoutDropoff: (n: number) => `${n} ride${n === 1 ? '' : 's'} without drop-off time`,
    withoutDistance: (n: number) => `${n} ride${n === 1 ? '' : 's'} without distance`,
    withoutRoute: (n: number) => `${n} ride${n === 1 ? '' : 's'} without route`,
    withoutFare: (n: number) => `${n} ride${n === 1 ? '' : 's'} without fare`,
  },
  strip: { prefix: 'TRIPFIELD //' },
  chips: [
    { id: 'roads', label: '01 ROOTS' },
    { id: 'city', label: '02 CANOPY' },
    { id: 'compass', label: '03 HELIOTROPE' },
    { id: 'clock', label: '04 BLOOMCLOCK' },
    { id: 'odo', label: '05 RINGS' },
    { id: 'receipt', label: '06 FIELD LOG' },
  ],
  controls: {
    soundOff: 'SOUND OFF',
    soundOn: 'SOUND ON',
    moreAria: 'More',
    uiShow: 'Show interface',
    uiHide: 'Hide interface',
    fullscreenEnter: 'Fullscreen',
    fullscreenExit: 'Exit fullscreen',
    soundAria: 'Sound',
    prevArt: 'Previous artwork',
    nextArt: 'Next artwork',
    artNav: 'Artwork navigation',
    liveStill: 'STILL · FULL VIEW',
  },
  aria: {
    artwork: 'Artwork',
    status: 'Status',
    controls: 'Controls',
    views: 'Views',
  },
  canvasAria: 'Trip artwork.',
  hints: {
    keyboard: 'Arrow keys step · Enter pins · Home resets · +/− zoom',
    spatialPointer: 'Drag to orbit · scroll to zoom',
    spatial: 'Drag to orbit · pinch to zoom',
    fixed: 'Drag to inspect',
    headphones: 'Headphones on?',
    tilt: 'Tilt your phone to look between layers. Motion stays on this device.',
    tiltUnavailable: 'Tilt unavailable. Use touch or mouse instead.',
    tiltDenied: 'Motion access was denied. Allow motion in browser settings, or use touch or mouse.',
    tiltInsecure: 'Tilt needs a secure connection. Open this page over https to use motion.',
    tiltReduced: 'Tilt is off while reduced motion is on.',
  },
  onboarding: {
    title: 'Get your Uber or Bolt export',
    onlyNote: 'Only Uber and Bolt exports are accepted.',
    tabsLabel: 'Export provider',
    tabs: { uber: 'Uber', bolt: 'Bolt' },
    uber: {
      url: 'https://privacy.uber.com/',
      open: 'Open privacy.uber.com',
      steps: [
        'Open privacy.uber.com and sign in.',
        'Choose "Download your data" and confirm the request.',
        "Uber emails you when it's ready. Save the ZIP to your phone.",
        'Come back here and choose that ZIP just as downloaded. No need to unzip it.',
      ],
      footnote: 'The download link in the email expires, so grab the file when it arrives.',
    },
    bolt: {
      url: 'https://bolt.eu/en/privacy/rider-data-export/',
      formUrl: 'https://bolt.eu/en/privacy/data-subject/',
      supportEmail: 'help@bolt.eu',
      open: 'Open Bolt data export',
      steps: [
        'Open the Bolt Rider app and tap Menu, then your name, Privacy, Personal data.',
        "Choose download. If your app has no Personal data option, use Bolt's privacy request form or email help@bolt.eu.",
        'Bolt emails a link when the ZIP is ready. Save the ZIP to your phone.',
        'Come back here and choose that ZIP just as downloaded. No need to unzip it.',
      ],
      footnote: 'Bolt can take a few days to prepare the export. The in-app option is not on every app version.',
    },
  },
  more: {
    title: 'More',
    localOnly: 'Local only. Trip data never leaves this device.',
    on: 'ON',
    off: 'OFF',
    askingVal: '…',
    statusOn: 'TILT · ON',
    statusCalibrating: 'TILT · CALIBRATING',
    statusAsking: 'TILT · ASKING',
    statusLabel: 'Tilt status',
  },
  sheet: {
    share: 'Share story video',
    shareExport: 'Share and export',
    tilt: 'Tilt',
    recenter: 'Recenter',
    tiltOff: 'Tilt off',
    led: 'LED quantise',
    about: 'About',
    close: 'Close',
    back: 'Back',
    imageRatio: 'Image ratio',
    shareMeta: '↗',
    sharePreparing: 'Preparing',
    saveImage: 'Save image',
    saveVideo: 'Save story video',
    dynamicRange: 'Dynamic range',
    rangeSdr: 'SDR',
    rangeHdr: 'HDR10',
    hdrFallback: 'HDR10 is unavailable on this device. Saved the SDR video instead.',
    hdrRetrySdr: 'HDR10 is unavailable here. Saving the SDR video instead.',
    hdrUnavailable: 'HDR10 is not available in this browser. Story video uses SDR.',
    webmFallback: 'This browser records WebM. Use Chrome, Edge or Safari for MP4.',
    videoLength: 'Story length',
    videoMeta: (sec: number) => `9:16 · ${sec}s`,
    videoUnsupported: 'Story video needs MediaRecorder and canvas capture. Try a current Chrome, Edge, Safari or Firefox.',
    videoStage: (label: string, percent: number) => `${label} · ${percent}%`,
    videoPreparing: 'Preparing',
    videoAudio: 'Rendering audio',
    videoRendering: 'Rendering',
    videoRecording: 'Recording',
    videoFinishing: 'Finishing',
    videoFailed: 'Could not record the story video in this browser. Try a current Chrome, Edge, Safari or Firefox.',
  },
  timeframe: {
    label: 'Timeframe',
    note: 'Last 12 and 6 months count back from your latest ride.',
    options: {
      all: 'All time',
      '1y': 'Last 12 months',
      '6m': 'Last 6 months',
    },
    compact: {
      all: 'All time',
      '1y': '12 months',
      '6m': '6 months',
    },
    empty: 'No rides in this export',
    summary: (rides: number, total: number, from: string, to: string): string => {
      const count = rides === total
        ? `${total} ride${total === 1 ? '' : 's'}`
        : `${rides} of ${total} rides`;
      return `${count} · ${from} – ${to}`;
    },
    insight: (view: string, text: string): string => `${view} · ${text}`,
    fallback: (from: string, to: string): string => `${from} is not available in this timeframe. Showing ${to}.`,
  },
  story: {
    brand: 'TRIPFIELD',
  },
  about: {
    title: 'About',
    paragraphs: [
      'Generative artwork, real time, dimensions variable.',
      'A city is a habitat built from movement. TRIPFIELD begins with the record of that movement, the rides that carry us between home, work, night and elsewhere, and returns them to the living world. Every trip is a line drawn through geography and time. An origin, a destination, a distance, a direction, a fare. Here those lines put down roots. Places flower into canopy. Bearings lean with the sun. Repeated journeys accumulate like growth rings.',
      'This is a work about the entanglement of nature, travel and technology. Mapping apps and fare systems turn the world into routes, zones and prices; botany and ecology describe it as canopy, habitat, season and succession. TRIPFIELD holds these vocabularies together and asks what each reveals about the other. The result is less a picture of data than a new geography, one in which the ordinary act of getting from one place to another becomes migration, metabolism and territorial imprint. Its interest lies in that double vision. The journey is never only a journey. It is also a way of belonging to the land, and of remaking it.',
      'TRIPFIELD is an independent personal artwork. Not affiliated with, endorsed by or sponsored by Uber Technologies, Inc. or Bolt. Uber and Bolt are trademarks of their respective owners.',
    ],
  },
  share: {
    videoNotAvailable: 'Sharing is not available in this browser, so the video was saved instead.',
    videoReady: 'Video ready. Tap Share story video again to open the share sheet.',
    videoFailed: 'Could not open the share sheet, so the video was saved instead.',
    videoPrepareFailed: 'Could not prepare the video. Try Save story video instead.',
    saveFailed: 'Could not save the image in this browser. Try a screenshot instead.',
  },
  audio: {
    unavailable: 'Sound is unavailable in this browser. The artwork stays silent.',
    reduced: 'Sound is off while reduced motion is on.',
  },
  utc: 'UTC',
} as const;

export const CHIP_NAMES: Record<string, string> = {
  roads: 'ROOTS', city: 'CANOPY', compass: 'HELIOTROPE', clock: 'BLOOMCLOCK', odo: 'RINGS', receipt: 'FIELD LOG',
};
