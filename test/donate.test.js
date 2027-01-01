const { test } = require('node:test');
const assert = require('node:assert');
const donate = require('../src/donate');

test('donate URL validation: https only', () => {
  assert.equal(donate.isValidDonateUrl('https://www.patreon.com/catcap'), true);
  assert.equal(donate.isValidDonateUrl('  https://www.patreon.com/catcap  '), true);
  assert.equal(donate.isValidDonateUrl('http://www.patreon.com/catcap'), false);
  assert.equal(donate.isValidDonateUrl(''), false);
  assert.equal(donate.isValidDonateUrl('patreon.com/catcap'), false);
  assert.equal(donate.isValidDonateUrl('https://localhost'), false);
  assert.equal(donate.normalizeDonateUrl('  https://x.co/a '), 'https://x.co/a');
});

test('donate URL resolution always yields a working Patreon link', () => {
  // Regression: v0.4.0 autosave recovery skipped init, leaving '' and a
  // disabled Donate button. Resolution must never return empty/invalid.
  assert.equal(donate.resolveDonateUrl(), donate.DEFAULT_DONATE_URL);
  assert.equal(donate.resolveDonateUrl(''), donate.DEFAULT_DONATE_URL);
  assert.equal(donate.resolveDonateUrl(null, undefined),
    donate.DEFAULT_DONATE_URL);
  assert.equal(donate.resolveDonateUrl('not a url', ''),
    donate.DEFAULT_DONATE_URL);
  assert.equal(donate.resolveDonateUrl('http://insecure.example/x'),
    donate.DEFAULT_DONATE_URL);
  assert.equal(
    donate.resolveDonateUrl('https://www.patreon.com/custom'),
    'https://www.patreon.com/custom');
  assert.equal(
    donate.resolveDonateUrl('', 'https://www.patreon.com/from-pkg'),
    'https://www.patreon.com/from-pkg');
  assert.equal(donate.DEFAULT_DONATE_URL,
    'https://www.patreon.com/cw/jealousjellyfish09');
});
