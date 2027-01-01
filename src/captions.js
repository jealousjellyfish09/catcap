// Auto-captions via bundled whisper.cpp (MIT) + ggml-tiny-q5_1 model.
// Fully offline: FFmpeg extracts 16 kHz mono WAV, whisper-cli transcribes
// to SRT, model.parseSrt turns it into editable caption cues.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const model = require('./model');

function whisperPaths(dirs) {
  const exeNames = process.platform === 'win32'
    ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'main'];
  let cli = null, modelFile = null;
  for (const dir of dirs || []) {
    if (!cli) {
      for (const n of exeNames) {
        const p = path.join(dir, n);
        if (fs.existsSync(p)) { cli = p; break; }
      }
    }
    if (!modelFile) {
      const p = path.join(dir, 'ggml-tiny-q5_1.bin');
      if (fs.existsSync(p)) modelFile = p;
    }
  }
  return { cli, modelFile, ready: Boolean(cli && modelFile) };
}

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign(
      { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, opts || {}),
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`${path.basename(cmd)} failed: ` +
            String(stderr || err.message).trim().slice(-1200)));
        } else resolve({ stdout, stderr });
      });
  });
}

// Transcribe one media file. Returns [{start,end,text}] in source seconds.
async function transcribeFile({ ffmpeg, whisperCli, modelFile, mediaPath,
                                language }) {
  if (!whisperCli || !modelFile) {
    throw new Error('Auto-captions engine (whisper.cpp) is not bundled ' +
      'in this build. You can still import an .srt file.');
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catcap-cap-'));
  try {
    const wav = path.join(tmp, 'audio.wav');
    await run(ffmpeg, ['-y', '-v', 'error', '-i', mediaPath,
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    const outBase = path.join(tmp, 'captions');
    const env = Object.assign({}, process.env);
    // Linux bundle ships .so files beside the binary.
    env.LD_LIBRARY_PATH = [path.dirname(whisperCli), env.LD_LIBRARY_PATH]
      .filter(Boolean).join(path.delimiter);
    env.DYLD_LIBRARY_PATH = [path.dirname(whisperCli),
      env.DYLD_LIBRARY_PATH].filter(Boolean).join(path.delimiter);
    await run(whisperCli, ['-m', modelFile, '-f', wav,
      '-osrt', '-of', outBase, '-l', language || 'auto',
      '-ml', '42', '-sow'], { env, timeout: 30 * 60 * 1000 });
    const srt = fs.readFileSync(outBase + '.srt', 'utf8');
    return model.parseSrt(srt);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
}

module.exports = { whisperPaths, transcribeFile };
