// Hardware & viewport emulation profiles for desktop, tablet, mobile, and low-end "potato" phones.

export const PROFILES = {
  desktop: {
    name: 'desktop',
    label: 'Desktop 720p',
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    formFactor: 'desktop',
    orientation: 'landscape',
    cpuThrottle: 1,
    network: null,
  },
  'desktop-fhd': {
    name: 'desktop-fhd',
    label: 'Desktop 1080p',
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    formFactor: 'desktop',
    orientation: 'landscape',
    cpuThrottle: 1,
    network: null,
  },
  tablet: {
    name: 'tablet',
    label: 'Tablet 1024×768',
    width: 1024,
    height: 768,
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    formFactor: 'tablet',
    orientation: 'landscape',
    cpuThrottle: 1,
    network: null,
  },
  mobile: {
    name: 'mobile',
    label: 'Mobile 390×844',
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'portrait',
    cpuThrottle: 1,
    network: null,
  },
  'mobile-landscape': {
    name: 'mobile-landscape',
    label: 'Mobile Landscape 844×390',
    width: 844,
    height: 390,
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'landscape',
    cpuThrottle: 1,
    network: null,
  },
  'iphone-se': {
    name: 'iphone-se',
    label: 'iPhone SE Landscape 667×375',
    width: 667,
    height: 375,
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'landscape',
    cpuThrottle: 1,
    network: null,
  },
  'android-bar': {
    name: 'android-bar',
    label: 'Android Address Bar 800×330 (2.625× DPR · Touch)',
    width: 800,
    height: 330,
    deviceScaleFactor: 2.625,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'landscape',
    cpuThrottle: 1,
    network: null,
  },
  'android-mid': {
    name: 'android-mid',
    label: 'Android Mid 800×360 (2× CPU · 4G)',
    width: 800,
    height: 360,
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'landscape',
    cpuThrottle: 2,
    network: {
      offline: false,
      latency: 80,
      downloadThroughput: (10 * 1024 * 1024) / 8, // 10 Mbps (~4G)
      uploadThroughput: (2 * 1024 * 1024) / 8,
    },
  },
  potato: {
    name: 'potato',
    label: 'Potato Phone (4× CPU)',
    width: 480,
    height: 270,
    deviceScaleFactor: 1,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'landscape',
    cpuThrottle: 4,
    network: {
      offline: false,
      latency: 180,
      downloadThroughput: (1.5 * 1024 * 1024) / 8, // 1.5 Mbps (~fast 3G)
      uploadThroughput: (0.4 * 1024 * 1024) / 8,
    },
  },
  'potato-portrait': {
    name: 'potato-portrait',
    label: 'Potato Portrait 360×640 (4× CPU · 3G)',
    width: 360,
    height: 640,
    deviceScaleFactor: 1,
    mobile: true,
    touch: true,
    formFactor: 'phone',
    orientation: 'portrait',
    cpuThrottle: 4,
    network: {
      offline: false,
      latency: 180,
      downloadThroughput: (1.5 * 1024 * 1024) / 8,
      uploadThroughput: (0.4 * 1024 * 1024) / 8,
    },
  },
};

function parseSize(spec) {
  if (typeof spec !== 'string') return null;
  const m = spec.trim().match(/^(\d{3,4})[x×](\d{3,4})(?:@(\d+(?:\.\d+)?))?((?::[a-z0-9.]+)*)$/i);
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  const out = { width, height };
  const mods = (m[4] || '').split(':').filter(Boolean).map((s) => s.toLowerCase());
  if (m[3]) out.deviceScaleFactor = Number(m[3]);
  const hasTouch = mods.includes('touch') || mods.includes('mobile');
  if (hasTouch || (out.deviceScaleFactor && out.deviceScaleFactor >= 2 && Math.max(width, height) <= 960)) {
    out.touch = true;
    out.mobile = true;
    out.formFactor = 'phone';
  }
  const cpuMod = mods.find((x) => /^cpu\d+$/.test(x));
  if (cpuMod) out.cpuThrottle = Number(cpuMod.slice(3));
  return out;
}

export function listProfiles() {
  return Object.values(PROFILES);
}

export function resolveProfile(name = 'desktop', overrides = {}) {
  const sizeFromName = parseSize(name);
  const base = (!sizeFromName && PROFILES[name]) ? PROFILES[name] : PROFILES.desktop;
  const sizeFromOverride = parseSize(overrides.size);
  const { size: _omitSize, ...rest } = overrides || {};
  const merged = {
    ...base,
    ...rest,
    ...(sizeFromName || {}),
    ...(sizeFromOverride || {}),
    name: rest.name || (sizeFromName ? `custom-${sizeFromName.width}x${sizeFromName.height}` : base.name),
  };
  merged.orientation = merged.height > merged.width ? 'portrait' : 'landscape';
  if (!merged.formFactor) merged.formFactor = merged.mobile ? 'phone' : 'desktop';
  if (sizeFromOverride) {
    merged.label = `${merged.label.split(' ')[0]} ${merged.width}×${merged.height}`;
  } else if (sizeFromName && !rest.label) {
    const dprNote = merged.deviceScaleFactor !== 1 ? ` @${merged.deviceScaleFactor}×` : '';
    const touchNote = merged.touch ? ' · Touch' : '';
    merged.label = `Custom ${merged.width}×${merged.height}${dprNote}${touchNote}`;
  }
  return merged;
}
