// Locating FFmpeg, and the first-run download of the pinned gyan.dev
// essentials build (Windows). SHA-256 is verified before extraction.
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');

const FFMPEG_URL = 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip';
const FFMPEG_SHA256 = 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd';
const FFMPEG_ZIP_BYTES = 119467219;
const ARCHIVE_MEMBERS = [
  'ffmpeg-9.1-essentials_build/bin/ffmpeg.exe',
  'ffmpeg-9.1-essentials_build/bin/ffprobe.exe',
];

const exeName = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

// Search order: beside Catcap.exe, then the app-data fallback folder,
// then PATH.
function findTool(name, searchDirs) {
  for (const dir of searchDirs) {
    if (!dir) continue;
    const cand = path.join(dir, exeName(name));
    if (fs.existsSync(cand)) return cand;
  }
  const pathVar = process.env.PATH || '';
  for (const dir of pathVar.split(path.delimiter)) {
    if (!dir) continue;
    const cand = path.join(dir, exeName(name));
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function toolsStatus(searchDirs) {
  const ffmpeg = findTool('ffmpeg', searchDirs);
  const ffprobe = findTool('ffprobe', searchDirs);
  return { ffmpeg, ffprobe, ready: Boolean(ffmpeg && ffprobe),
           missing: [!ffmpeg && 'ffmpeg', !ffprobe && 'ffprobe'].filter(Boolean) };
}

function isWritable(dir) {
  try {
    const probeFile = path.join(dir, '.catcap-write-test');
    fs.writeFileSync(probeFile, 'ok');
    fs.unlinkSync(probeFile);
    return true;
  } catch (_) { return false; }
}

function download(url, dest, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Catcap/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error('Too many redirects downloading FFmpeg.'));
        let next;
        try { next = new URL(res.headers.location, url).href; }
        catch (_) { return reject(new Error('Bad redirect downloading FFmpeg.')); }
        if (!next.startsWith('https://')) return reject(new Error('Refused non-https FFmpeg redirect.'));
        return resolve(download(next, dest, onProgress, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`FFmpeg download failed (HTTP ${res.statusCode}).`));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10) || FFMPEG_ZIP_BYTES;
      let received = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => {
        received += chunk.length;
        if (onProgress) onProgress({ stage: 'downloading', received, total,
                                     fraction: Math.min(1, received / total) });
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(dest)));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('FFmpeg download timed out.')));
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (d) => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`${cmd} failed: ${String(stderr || err.message).trim()}`));
        else resolve(stdout);
      });
  });
}

// Extract ffmpeg.exe + ffprobe.exe from the verified zip into destDir.
// Windows: built-in tar.exe (bsdtar reads zip), PowerShell fallback.
async function extractTools(zipPath, destDir) {
  const staging = path.join(destDir, '.catcap-ffmpeg-staging');
  fs.mkdirSync(staging, { recursive: true });
  try {
    if (process.platform === 'win32') {
      const tar = 'C:\\Windows\\System32\\tar.exe';
      try {
        await run(fs.existsSync(tar) ? tar : 'tar',
          ['-xf', zipPath, '-C', staging, ...ARCHIVE_MEMBERS]);
      } catch (_) {
        await run('powershell.exe', ['-NoProfile', '-Command',
          `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' ` +
          `-DestinationPath '${staging.replace(/'/g, "''")}' -Force`]);
      }
    } else {
      await run('unzip', ['-o', zipPath, ...ARCHIVE_MEMBERS, '-d', staging]);
    }
    for (const member of ARCHIVE_MEMBERS) {
      const src = path.join(staging, member);
      if (!fs.existsSync(src)) throw new Error(`Archive did not contain ${member}`);
      fs.copyFileSync(src, path.join(destDir, path.basename(member)));
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

// Full first-run setup. destDir is beside Catcap.exe when writable, else
// the app-data fallback (caller decides and passes both candidates).
async function setupFfmpeg(candidates, onProgress, log) {
  if (process.platform !== 'win32') {
    throw new Error('FFmpeg is missing from this build. Reinstall Catcap; ' +
      'the bundled FFmpeg should be inside the app.');
  }
  const destDir = candidates.find((d) => d && isWritable(d));
  if (!destDir) {
    throw new Error('Catcap cannot write to its folder or app-data folder, so it ' +
      'cannot install FFmpeg automatically. Manual fix: download FFmpeg from ' +
      'gyan.dev and place ffmpeg.exe and ffprobe.exe in the same folder as Catcap.exe.');
  }
  if (log) log(`FFmpeg setup: installing into ${destDir}`);
  const zipPath = path.join(destDir, 'ffmpeg-download.zip');
  try {
    await download(FFMPEG_URL, zipPath, onProgress);
    if (onProgress) onProgress({ stage: 'verifying', fraction: 1 });
    const hash = await sha256File(zipPath);
    if (hash !== FFMPEG_SHA256) {
      throw new Error(`Downloaded FFmpeg failed its safety check (SHA-256 mismatch). ` +
        `Nothing was installed. Please try again.`);
    }
    if (onProgress) onProgress({ stage: 'extracting', fraction: 1 });
    await extractTools(zipPath, destDir);
  } finally {
    try { fs.unlinkSync(zipPath); } catch (_) {}
  }
  if (onProgress) onProgress({ stage: 'done', fraction: 1 });
  return destDir;
}

module.exports = { FFMPEG_URL, FFMPEG_SHA256, FFMPEG_ZIP_BYTES, ARCHIVE_MEMBERS,
                   findTool, toolsStatus, isWritable, download, sha256File,
                   extractTools, setupFfmpeg };
