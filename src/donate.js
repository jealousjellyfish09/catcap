// Donate URL validation + resolution. Catcap is free forever (no
// paywall, no watermark); donations are optional, via Patreon.
'use strict';
(function (global) {
  // Baked-in default so Donate works out of the box even if settings or
  // package.json resolution ever fails (v0.4.0 bug: an autosave-recovery
  // early return skipped init, leaving the Patreon button disabled).
  const DEFAULT_DONATE_URL = 'https://www.patreon.com/cw/jealousjellyfish09';
  function normalizeDonateUrl(value) {
    return String(value || '').trim();
  }
  function isValidDonateUrl(value) {
    const url = normalizeDonateUrl(value);
    if (!url) return false;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && parsed.hostname.includes('.') && !parsed.username && !parsed.password;
    } catch (_) { return false; }
  }
  // First valid candidate wins; always falls back to the default, so the
  // Donate button is never dead. Empty/invalid saved values are ignored.
  function resolveDonateUrl() {
    for (const candidate of arguments) {
      if (isValidDonateUrl(candidate)) return normalizeDonateUrl(candidate);
    }
    return DEFAULT_DONATE_URL;
  }
  const api = { DEFAULT_DONATE_URL, normalizeDonateUrl,
                isValidDonateUrl, resolveDonateUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CatcapDonate = api;
})(typeof window !== 'undefined' ? window : globalThis);
