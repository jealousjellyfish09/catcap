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
  const pa=va.pre.split('.'),pb=vb.pre.split('.');
  for(let i=0;i<Math.max(pa.length,pb.length);i++){const x=pa[i],y=pb[i];if(x===undefined)return -1;if(y===undefined)return 1;const nx=/^\d+$/.test(x),ny=/^\d+$/.test(y);if(nx&&ny&&+x!==+y)return +x>+y?1:-1;if(x!==y)return x>y?1:-1;} return 0;
}

function isPlaceholderRepo(repo) {
  return !repo || typeof repo !== 'string' || repo.includes('..') ||
    !/^[\w.-]+\/[\w.-]+$/.test(repo.trim()) ||
    /YOUR_|OWNER|placeholder/i.test(repo);
}

// A saved settings repo must never permanently break updates: only a
// valid owner/name overrides the repo baked into package.json.
function resolveUpdateRepo(settingsRepo, fallbackRepo) {
  const saved = typeof settingsRepo === 'string' ? settingsRepo.trim() : '';
  if (saved && !isPlaceholderRepo(saved)) return saved;
  return isPlaceholderRepo(fallbackRepo) ? '' : String(fallbackRepo).trim();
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
        : !platform ? assets.find((a) => /\.zip$/i.test(a.name || '')) : null) || null; // explicit platform = strict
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
          return reject(new Error(`GitHub API HTTP ${res.statusCode}` +
          (res.statusCode === 403 || res.statusCode === 429
            ? ' (rate limited or blocked — try again later, VPN off)' : '')));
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
    const skipped = parseVersion(opts.skippedVersion) ? opts.skippedVersion : null;
    if (!parseVersion(opts.currentVersion)) return { status: 'error', error: 'Installed version is unreadable; reinstall Catcap to fix updates.', release };
    if (compareVersions(release.version, opts.currentVersion) <= 0) {
      return { status: 'current', currentVersion: opts.currentVersion, release,
               clearSkipped: Boolean(skipped &&
                 compareVersions(opts.currentVersion, skipped) >= 0) };
    }
    if (skipped && compareVersions(release.version, skipped) <= 0) {
      return { status: 'skipped', currentVersion: opts.currentVersion, release,
               skippedVersion: skipped };
    }
    // Newer than the skipped version: offer it and clear the old skip.
    return { status: 'available', currentVersion: opts.currentVersion, release,
             clearSkipped: Boolean(skipped) };
  } catch (e) {
    return { status: 'error', error: String(e && e.message || e) };
  }
}

module.exports = { parseVersion, compareVersions, isPlaceholderRepo,
                   resolveUpdateRepo, parseRelease, checkForUpdate, fetchJson };
