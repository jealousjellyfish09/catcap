'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const update = require('../src/update');
const pro = require('../src/pro');

test('semver compare', () => {
  assert.equal(update.compareVersions('0.3.0', '0.2.9'), 1);
  assert.equal(update.compareVersions('v0.3.0', '0.3.0'), 0);
  assert.equal(update.compareVersions('0.2.0', '0.3.0'), -1);
  assert.equal(update.compareVersions('1.0.0', '1.0.0-beta.1'), 1);
  assert.equal(update.compareVersions('garbage', '1.0.0'), 0);
  assert.deepEqual(update.parseVersion('v1.2.3').raw, '1.2.3');
});

test('release parsing picks zip asset', () => {
  const rel = update.parseRelease({
    tag_name: 'v0.4.0', name: 'Catcap 0.4.0', body: 'New stuff',
    html_url: 'https://github.com/x/catcap/releases/v0.4.0',
    assets: [
      { name: 'notes.txt', browser_download_url: 'https://example.com/n' },
      { name: 'Catcap.zip', browser_download_url: 'https://example.com/c.zip' },
    ],
  });
  assert.equal(rel.version, '0.4.0');
  assert.equal(rel.downloadUrl, 'https://example.com/c.zip');
});

test('checkForUpdate: manifest override, skipped, placeholder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcap-update-'));
  const manifest = path.join(dir, 'update-manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({
    tag_name: 'v9.9.9', body: 'Future', html_url: 'https://example.com/r',
  }));
  const avail = await update.checkForUpdate({
    currentVersion: '0.3.0', repo: 'YOUR_GITHUB_USERNAME/catcap',
    manifestPath: manifest,
  });
  assert.equal(avail.status, 'available');
  assert.equal(avail.release.version, '9.9.9');

  const skipped = await update.checkForUpdate({
    currentVersion: '0.3.0', skippedVersion: '9.9.9', manifestPath: manifest,
  });
  assert.equal(skipped.status, 'skipped');

  const unconfigured = await update.checkForUpdate({
    currentVersion: '0.3.0', repo: 'YOUR_GITHUB_USERNAME/catcap',
  });
  assert.equal(unconfigured.status, 'unconfigured');

  const current = await update.checkForUpdate({
    currentVersion: '0.3.0', repo: 'someone/catcap',
    fetchJsonImpl: async () => ({ tag_name: 'v0.3.0' }),
  });
  assert.equal(current.status, 'current');

  const offline = await update.checkForUpdate({
    currentVersion: '0.3.0', repo: 'someone/catcap',
    fetchJsonImpl: async () => { throw new Error('offline'); },
  });
  assert.equal(offline.status, 'error');
});

test('pro license key format stub', () => {
  assert.equal(pro.isPro('CATCAP-PRO-ABCD-1234-WXYZ'), true);
  assert.equal(pro.isPro('catcap-pro-abcd-1234-wxyz'), true);
  assert.equal(pro.isPro(''), false);
  assert.equal(pro.isPro('CATCAP-PRO-short'), false);
  assert.ok(pro.PRO_FEATURES.export2160);
});
