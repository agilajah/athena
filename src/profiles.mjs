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
  const m = spec.trim().match(/^(\d{3,4})[x×](\d{3,4})$/i);
  if (!m) return null;
  return { width: Number(m[1]), height: Number(m[2]) };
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
    merged.label = `Custom ${merged.width}×${merged.height}`;
  }
  return merged;
}
