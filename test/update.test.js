'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const update = require('../src/update');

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


test('release asset picks per platform', () => {
  const data = { tag_name: 'v0.5.0', assets: [
    { name: 'Catcap-Mac-0.5.0.zip', browser_download_url: 'https://e/mac.zip' },
    { name: 'Catcap-Setup-0.5.0.exe', browser_download_url: 'https://e/setup.exe' },
  ] };
  assert.equal(update.parseRelease(data, 'darwin').downloadUrl, 'https://e/mac.zip');
  assert.equal(update.parseRelease(data, 'win32').downloadUrl, 'https://e/setup.exe');
});

test('resolveUpdateRepo: bad saved repo cannot break updates', () => {
  assert.equal(update.resolveUpdateRepo('', 'jealousjellyfish09/catcap'),
    'jealousjellyfish09/catcap');
  assert.equal(update.resolveUpdateRepo('garbage!!', 'jealousjellyfish09/catcap'),
    'jealousjellyfish09/catcap');
  assert.equal(update.resolveUpdateRepo('YOUR_NAME/catcap', 'jealousjellyfish09/catcap'),
    'jealousjellyfish09/catcap');
  assert.equal(update.resolveUpdateRepo('someone/other', 'jealousjellyfish09/catcap'),
    'someone/other');
  assert.equal(update.resolveUpdateRepo(null, ''), '');
});

test('newer than skipped is available and clears skip', async () => {
  const r = await update.checkForUpdate({
    currentVersion: '0.5.0', repo: 'someone/catcap', skippedVersion: '0.6.0',
    fetchJsonImpl: async () => ({ tag_name: 'v0.6.1', assets: [] }),
  });
  assert.equal(r.status, 'available');
  assert.equal(r.clearSkipped, true);
  const cur = await update.checkForUpdate({
    currentVersion: '0.6.1', repo: 'someone/catcap', skippedVersion: '0.6.0',
    fetchJsonImpl: async () => ({ tag_name: 'v0.6.1', assets: [] }),
  });
  assert.equal(cur.status, 'current');
  assert.equal(cur.clearSkipped, true);
});
