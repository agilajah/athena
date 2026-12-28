// Hardware & viewport emulation profiles for desktop, mobile, and low-end "potato" phones.

export const PROFILES = {
  desktop: {
    name: 'desktop',
    label: 'Desktop 720p',
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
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
    cpuThrottle: 1,
    network: null,
  },
  potato: {
    name: 'potato',
    label: 'Potato Phone (4× CPU)',
    width: 480,
    height: 270,
    deviceScaleFactor: 1,
    mobile: true,
    touch: true,
    cpuThrottle: 4,
    network: {
      offline: false,
      latency: 180,
      downloadThroughput: (1.5 * 1024 * 1024) / 8, // 1.5 Mbps (~fast 3G)
      uploadThroughput: (0.4 * 1024 * 1024) / 8,
    },
  },
};

export function resolveProfile(name = 'desktop', overrides = {}) {
  const base = PROFILES[name] || PROFILES.desktop;
  return {
    ...base,
    ...overrides,
    name: overrides.name || base.name,
  };
}
