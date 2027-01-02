// FFmpeg/ffprobe integration for the main process and the headless
// self-test. Tools are located by the caller (see ffmpeg-setup.js).
'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const model = require('./model');

const VIDEO_EXT = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'mpg', 'mpeg', '3gp'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif'];
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

function kindFromPath(p) {
  const ext = path.extname(p).slice(1).toLowerCase();
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (AUDIO_EXT.includes(ext)) return 'audio';
  return null;
}

function probe(ffprobePath, filePath) {
  return new Promise((resolve, reject) => {
    if (!filePath || typeof filePath !== 'string') {
      return reject(new Error('Media path is required.'));
    }
    if (!fs.existsSync(filePath)) {
      return reject(new Error(`Media file not found: ${filePath}`));
    }
    execFile(ffprobePath, ['-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,width,height',
      '-of', 'json', filePath], { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`Can't read ${path.basename(filePath)} — it may be corrupt or not a video/image/audio file. Try another file.`));
      let v;
      try { v = JSON.parse(stdout); } catch (e) { return reject(new Error('Bad ffprobe output')); }
      let duration = parseFloat(v.format && v.format.duration) || 0;
      let width = 0, height = 0, hasVideo = false, hasAudio = false;
      (v.streams || []).forEach((s) => {
        if (s.codec_type === 'video' && s.width > 0 && s.height > 0 && !hasVideo) {
          hasVideo = true; width = s.width; height = s.height;
        }
        if (s.codec_type === 'audio') hasAudio = true;
      });
      let kind = kindFromPath(filePath);
      // Animated GIFs are video streams; -loop 1 image input fails on them.
      if (/\.gif$/i.test(filePath) && hasVideo) kind = 'video';
      if (!hasVideo && hasAudio) kind = 'audio';
      if (hasVideo && kind === 'audio') kind = 'video';
      if (!kind) {
        if (hasVideo && duration > 0) kind = 'video';
        else if (hasVideo) kind = 'image';
        else if (hasAudio) kind = 'audio';
        else return reject(new Error(`Unsupported file type: ${path.basename(filePath)}`));
      }
      if (kind === 'image') { duration = 3; hasAudio = false; }
      if (duration <= 0) duration = 3;
      resolve({ id: 0, path: filePath, name: path.basename(filePath), kind,
                duration, width, height, hasAudio });
    });
  });
}

function thumbnail(ffmpegPath, filePath, kind) {
  return new Promise((resolve) => {
    if (kind === 'audio') return resolve(null);
    const args = ['-v', 'error'];
    if (kind === 'video') args.push('-ss', '0.5');
    args.push('-i', filePath, '-frames:v', '1', '-vf', "scale='min(192,iw)':-2",
      '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '5', '-');
    execFile(ffmpegPath, args, { maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout) => {
        if (err || !stdout || !stdout.length) return resolve(null);
        resolve('data:image/jpeg;base64,' + stdout.toString('base64'));
      });
  });
}

function fontFile() {
  const candidates = process.platform === 'win32'
    ? ['C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/Nirmala.ttc', 'C:/Windows/Fonts/arial.ttf', 'C:/Windows/Fonts/calibri.ttf']
    : process.platform === 'darwin'
      ? ['/System/Library/Fonts/Supplemental/Arial Bold.ttf',
         '/System/Library/Fonts/Supplemental/Arial.ttf',
         '/Library/Fonts/Arial.ttf',
         '/System/Library/Fonts/Helvetica.ttc']
      : ['/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf',
         '/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf',
         '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
         '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
         '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// Export project to MP4. onProgress(0..1). Returns {promise, cancel}.
function exportProject(ffmpegPath, project, outputPath, onProgress, options) {
  const usedIds = new Set([...(project.clips||[]).map(c=>c.mediaId),
    ...(project.overlays||[]).map(o=>o.mediaId),
    ...(project.audioTracks||[]).map(a=>a.mediaId), project.musicMediaId]);
  (project.media || []).forEach((m) => {
    if (usedIds.has(m.id) && m.path && !fs.existsSync(m.path)) {
      throw new Error(`Media file is missing: ${m.path}. Relink it in the Media panel, then export again.`);
    }
  });
  (project.clips || []).forEach((c) => {
    if (c.lutPath && !fs.existsSync(c.lutPath)) {
      throw new Error(`LUT file is missing: ${c.lutPath}. Remove it from the clip, then export again.`);
    }
  });
  const { args, total } = model.buildExport(project, outputPath,
    Object.assign({ fontFile: fontFile() }, options || {}));
  const child = spawn(ffmpegPath, args, { windowsHide: true });
  let stderr = '';
  let stdoutBuf = '';
  let cancelled = false;
  child.stdout.on('data', (d) => {
    stdoutBuf += d.toString();
    const lines = stdoutBuf.split('\n');
    stdoutBuf = lines.pop();
    lines.forEach((line) => {
      const m = line.match(/^out_time_ms=(\d+)/);
      if (m && total > 0 && onProgress) {
        onProgress(Math.min(1, (parseInt(m[1], 10) / 1e6) / total));
      }
    });
  });
  child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-8000); });
  const promise = new Promise((resolve, reject) => {
    child.on('error', (e) => reject(new Error(`Could not run ffmpeg: ${e.message}`)));
    child.on('close', (code) => {
      if (cancelled) { try { fs.unlinkSync(outputPath); } catch (_) {} return reject(new Error('Export cancelled.')); }
      if (code === 0) {
        let size = 0;
        try { size = fs.statSync(outputPath).size; } catch (_) {}
        if (size < 1024) return reject(new Error('Export produced an empty file. Check clip trims and media, then try again.'));
        if (onProgress) onProgress(1); resolve(outputPath);
      }
      else { try { fs.unlinkSync(outputPath); } catch (_) {} const e=new Error('Export failed. Check that all clips still exist and trims are valid, then try again. Details are in catcap-log.txt.'); e.ffmpegStderr=stderr; reject(e); }
    });
  });
  let timer = null;
  if (options && options.timeoutMs) timer = setTimeout(() => { cancelled = true; try { child.kill('SIGKILL'); } catch (_) {} }, options.timeoutMs);
  promise.then(() => clearTimeout(timer), () => clearTimeout(timer));
  return { promise, cancel: () => { cancelled = true; try { child.kill(); setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 3000); } catch (_) {} } };
}

module.exports = { probe, thumbnail, exportProject, fontFile, kindFromPath };
