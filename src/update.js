// Catcap update checker: GitHub Releases API + local manifest override.
// Pure parsing/comparison helpers are unit-tested; network failures are
// reported as {status:'error'} and never thrown to the UI.
'use strict';
const fs = require('fs');
const https = require('https');

function parseVersion(v) {
  if (!v) return null;
  const m = String(v).trim().replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null,
           raw: `${m[1]}.${m[2]}.${m[3]}${m[4] ? '-' + m[4] : ''}` };
}

// Returns 1 if a > b, -1 if a < b, 0 if equal/invalid.
function compareVersions(a, b) {
  const va = parseVersion(a), vb = parseVersion(b);
  if (!va || !vb) return 0;
  for (const k of ['major', 'minor', 'patch']) {
    if (va[k] !== vb[k]) return va[k] > vb[k] ? 1 : -1;
  }
  if (va.pre === vb.pre) return 0;
  if (!va.pre) return 1;          // release > prerelease
  if (!vb.pre) return -1;
  return va.pre > vb.pre ? 1 : -1;
}

function isPlaceholderRepo(repo) {
  return !repo || repo.includes('..') || !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    /YOUR_|OWNER|placeholder/i.test(repo);
}

// Normalize a GitHub release object (or a local manifest with the same
// shape) into what the popup needs.
function parseRelease(data, platform) {
  if (!data || typeof data !== 'object') return null;
  const version = parseVersion(data.tag_name || data.version || data.name);
  if (!version) return null;
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const zip = (platform === 'darwin'
      ? assets.find((a) => /mac.*\.zip$/i.test(a.name || ''))
      : platform === 'win32'
        ? assets.find((a) => /setup.*\.exe$/i.test(a.name || '')) ||
          assets.find((a) => /windows.*\.zip$/i.test(a.name || ''))
        : null) ||
    assets.find((a) => /\.zip$/i.test(a.name || '')) || null;
  return {
    version: version.raw,
    name: data.name || `Catcap ${version.raw}`,
    notes: String(data.body || data.notes || '').slice(0, 4000),
    pageUrl: data.html_url || data.pageUrl || null,
    downloadUrl: (zip && (zip.browser_download_url || zip.url)) ||
      data.downloadUrl || data.html_url || data.pageUrl || null,
    publishedAt: data.published_at || null,
    prerelease: Boolean(data.prerelease),
  };
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'Catcap-Updater', 'Accept': 'application/vnd.github+json' },
    }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; if (body.length > 2e6) req.destroy(new Error('Update response too large')); });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`GitHub API HTTP ${res.statusCode}`));
        }
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(new Error('Bad JSON from GitHub API')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('Update check timed out')));
  });
}

// options: {currentVersion, repo, skippedVersion, manifestPath, fetchJsonImpl}
// Returns {status: 'available'|'current'|'skipped'|'unconfigured'|'error', ...}
async function checkForUpdate(options) {
  const opts = options || {};
  try {
    let data = null;
    if (opts.manifestPath && fs.existsSync(opts.manifestPath)) {
      data = JSON.parse(fs.readFileSync(opts.manifestPath, 'utf8'));
    } else if (isPlaceholderRepo(opts.repo)) {
      return { status: 'unconfigured', currentVersion: opts.currentVersion };
    } else {
      const fetchImpl = opts.fetchJsonImpl || fetchJson;
      data = await fetchImpl(
        `https://api.github.com/repos/${opts.repo}/releases/latest`);
    }
    const release = parseRelease(data, opts.platform || process.platform);
    if (!release) return { status: 'error', error: 'Could not parse release info' };
    if (compareVersions(release.version, opts.currentVersion) <= 0) {
      return { status: 'current', currentVersion: opts.currentVersion, release };
    }
    if (opts.skippedVersion &&
        compareVersions(release.version, opts.skippedVersion) <= 0) {
      return { status: 'skipped', currentVersion: opts.currentVersion, release };
    }
    return { status: 'available', currentVersion: opts.currentVersion, release };
  } catch (e) {
    return { status: 'error', error: String(e && e.message || e) };
  }
}

module.exports = { parseVersion, compareVersions, isPlaceholderRepo, parseRelease,
                   parseRelease, checkForUpdate, fetchJson };
