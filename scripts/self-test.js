// Headless export self-test: generates a test video, exports a 2-clip
// project with fade transition + sepia + text + audio fades + music,
// then verifies the MP4 with ffprobe. Usage: node scripts/self-test.js
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../src/model');
const exporter = require('../src/exporter');
const setup = require('../src/ffmpeg-setup');

async function main() {
  const status = setup.toolsStatus([]);
  if (!status.ready) throw new Error('ffmpeg/ffprobe not found on PATH');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcap-electron-test-'));
  const input = path.join(dir, 'input.mp4');
  const musicPath = path.join(dir, 'music.wav');
  const output = path.join(dir, 'output.mp4');
  console.log('Catcap Electron self-test');
  console.log('  ffmpeg:', status.ffmpeg);

  execFileSync(status.ffmpeg, ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', input]);
  execFileSync(status.ffmpeg, ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=6', musicPath]);

  const project = M.newProject();
  const media = await exporter.probe(status.ffprobe, input);
  media.id = project.nextId++;
  project.media.push(media);
  const music = await exporter.probe(status.ffprobe, musicPath);
  music.id = project.nextId++;
  project.media.push(music);
  project.musicMediaId = music.id;
  project.musicVolume = 0.4;
  project.musicFadeIn = 0.4;
  project.musicFadeOut = 0.8;

  const clip1 = M.newClip(project.nextId++, media);
  clip1.trimStart = 0; clip1.trimEnd = 2;
  clip1.filter = 'TealOrange';
  clip1.effects.sepia = true;
  clip1.effects.glitch = true;
  clip1.effects.filmGrain = true;
  clip1.transitionToNext = 'WhipPan';
  clip1.transitionDuration = 0.5;
  clip1.audioFadeIn = 0.3;
  const clip2 = M.newClip(project.nextId++, media);
  clip2.trimStart = 3; clip2.trimEnd = 6; clip2.speed = 1.5; // 2s on timeline
  clip2.audioFadeOut = 0.5;
  project.clips = [clip1, clip2];
  project.texts = [{ id: project.nextId++, text: 'Catcap test', start: 0,
                     end: 3.5, size: 0.06, color: '#ffffff', position: 'Bottom',
                     animation: 'Pop' }];
  project.captions = [{ id: project.nextId++, start: 0.2, end: 3.2,
                        text: 'Self test captions' }];
  project.aspect = '16:9';
  project.exportLongSide = 720;

  const expected = M.totalDuration(project); // 2 + 2 - 0.5 = 3.5
  console.log(`  project: 2 clips + fade transition + sepia + text + fades + music, expected ${expected.toFixed(2)}s`);
  let lastPct = -1;
  const { promise } = exporter.exportProject(status.ffmpeg, project, output, (f) => {
    const pct = Math.round(f * 100);
    if (pct !== lastPct) { lastPct = pct; process.stdout.write(`\r  export ${pct}%`); }
  });
  await promise;
  console.log('');
  const probed = await exporter.probe(status.ffprobe, output);
  const size = fs.statSync(output).size;
  console.log(`  output: ${size} bytes, ${probed.duration.toFixed(2)}s, ` +
    `${probed.width}x${probed.height}, audio=${probed.hasAudio}`);
  // Confirm stream codecs explicitly.
  const streams = execFileSync(status.ffprobe, ['-v', 'error', '-show_entries',
    'stream=codec_name', '-of', 'csv=p=0', output]).toString().trim().split('\n');
  console.log('  streams:', streams.join(', '));
  if (!streams.includes('h264') || !streams.includes('aac')) {
    throw new Error('Output is missing h264 or aac stream');
  }
  if (Math.abs(probed.duration - expected) > 0.6) {
    throw new Error(`Duration ${probed.duration} differs from expected ${expected}`);
  }
  console.log('SELF-TEST OK');
  fs.rmSync(dir, { recursive: true, force: true });
}

main().catch((e) => { console.error('SELF-TEST FAILED:', e.message); process.exit(1); });
