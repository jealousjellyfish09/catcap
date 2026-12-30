// Catcap Pro feature flag + license-key format check.
// STUB: this only validates the key FORMAT locally. Real license
// verification (server-side, via the payment provider) comes later —
// see MONETIZATION.md. Do not treat this as copy protection.
(function (global) {
  'use strict';
  const KEY_RE = /^CATCAP-PRO-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
  function normalizeKey(key) {
    return String(key || '').trim().toUpperCase();
  }
  function isValidKeyFormat(key) {
    return KEY_RE.test(normalizeKey(key));
  }
  // Features gated behind Pro. Existing free features are never gated.
  const PRO_FEATURES = {
    export2160: '4K (2160p) export',
    batchExport: 'Batch export',
    templates: 'Template pack',
    aiTools: 'AI tools',
  };
  function isPro(licenseKey) {
    return isValidKeyFormat(licenseKey);
  }
  const api = { KEY_RE, normalizeKey, isValidKeyFormat, PRO_FEATURES, isPro };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CatcapPro = api;
})(typeof window !== 'undefined' ? window : globalThis);
