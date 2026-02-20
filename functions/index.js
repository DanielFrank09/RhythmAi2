const express = require('express');
const cors = require('cors');
const fetch = (...args) => import('node-fetch').then(({default: f}) => f(...args));
const youtubedl = require('youtube-dl-exec');
const ffmpegPath = require('ffmpeg-static');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const app = express();
app.use(cors());
app.use(express.json());

const MAX_ANALYZE_SECONDS = 6 * 60;
const TARGET_SAMPLE_RATE = 22050;
const LANE_COUNT = 4;

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.yt',
];

function normalizeBase(url) { return url.replace(/\/+$/, ''); }

async function getDynamicPipedInstances() {
  try {
    const resp = await fetch('https://piped-instances.kavin.rocks/');
    if (!resp.ok) return [];
    const data = await resp.json();
    return data.map(i => i.api_url).filter(Boolean).map(normalizeBase);
  } catch (e) { return []; }
}

// Support both '/youtube-search' and '/api/youtube-search' (hosting rewrites may preserve '/api' prefix)
app.get(['/youtube-search', '/api/youtube-search'], async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  if (!q) return res.status(400).json({ error: 'missing q' });
  const pipedCandidates = Array.from(new Set([...(await getDynamicPipedInstances()), ...PIPED_INSTANCES.map(normalizeBase)]));
  for (const base of pipedCandidates) {
    try {
      const url = `${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`;
      const r = await fetch(url, { headers: { 'User-Agent': 'RhythmAI/1.0' } });
      if (!r.ok) continue;
      const data = await r.json();
      const items = (data.items || []).filter(it => it.type === 'stream' && it.url && it.title).slice(0,20);
      const results = items.map(item => {
        const match = (item.url || '').match(/[?&]v=([A-Za-z0-9_-]{11})/);
        const videoId = match ? match[1] : (item.url||'').split('/').pop();
        return { videoId, title: item.title, thumbnail: item.thumbnail, uploaderName: item.uploaderName, duration: item.duration || 0 };
      }).filter(r => r.videoId && r.videoId.length === 11);
      return res.json({ results });
    } catch (e) { /* try next */ }
  }
  res.status(502).json({ error: 'Search unavailable' });
});

function extractYouTubeVideoId(input) {
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;
  try { const u = new URL(input); if (u.hostname.includes('youtu.be')) return u.pathname.split('/').filter(Boolean)[0] || null; const v = u.searchParams.get('v'); if (v) return v; const seg = u.pathname.split('/').filter(Boolean); const idx = seg.findIndex(s=> s==='shorts' || s==='embed'); if (idx>=0) return seg[idx+1]||null; } catch(e) { return null; }
  return null;
}

function isLikelyYouTubeUrl(input) {
  try {
    const u = new URL(input);
    const host = u.hostname.toLowerCase();
    return host.includes('youtube.com') || host.includes('youtu.be') || host.includes('music.youtube.com');
  } catch {
    return false;
  }
}

function laneFromStrength(index, strength) {
  const laneBase = index % LANE_COUNT;
  if (strength > 1.85) return (laneBase + 1) % LANE_COUNT;
  if (strength > 1.45) return (laneBase + 2) % LANE_COUNT;
  return laneBase;
}

function estimateBpm(onsetTimesSec) {
  if (!Array.isArray(onsetTimesSec) || onsetTimesSec.length < 8) return 120;

  const intervals = [];
  for (let i = 1; i < onsetTimesSec.length; i++) {
    const dt = onsetTimesSec[i] - onsetTimesSec[i - 1];
    if (dt > 0.18 && dt < 1.2) intervals.push(dt);
  }
  if (intervals.length < 5) return 120;

  const histogram = new Map();
  for (const dt of intervals) {
    let bpm = 60 / dt;
    while (bpm < 80) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    const key = Math.round(bpm);
    histogram.set(key, (histogram.get(key) || 0) + 1);
  }

  let best = { bpm: 120, score: -1 };
  for (const [bpm, score] of histogram.entries()) {
    if (score > best.score) best = { bpm, score };
  }

  return Math.max(80, Math.min(180, best.bpm));
}

function generateBeatmapFromPcmBuffer(pcmBuffer, sampleRate = TARGET_SAMPLE_RATE) {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount < sampleRate * 10) {
    return {
      bpm: 120,
      notes: [],
      durationSeconds: sampleCount / sampleRate,
    };
  }

  const frameSize = Math.max(256, Math.floor(sampleRate * 0.02));
  const frameCount = Math.floor(sampleCount / frameSize);
  const energies = new Array(frameCount);

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
    const startSample = frameIndex * frameSize;
    let sumSquares = 0;
    for (let i = 0; i < frameSize; i++) {
      const offset = (startSample + i) * 2;
      const sample = pcmBuffer.readInt16LE(offset) / 32768;
      sumSquares += sample * sample;
    }
    energies[frameIndex] = Math.sqrt(sumSquares / frameSize);
  }

  const smoothWindow = 12;
  const smoothed = new Array(frameCount);
  let rolling = 0;
  for (let i = 0; i < frameCount; i++) {
    rolling += energies[i];
    if (i >= smoothWindow) rolling -= energies[i - smoothWindow];
    const denom = Math.min(i + 1, smoothWindow);
    smoothed[i] = rolling / denom;
  }

  const localWindow = 25;
  const minGapFrames = Math.floor(0.1 / (frameSize / sampleRate));
  const onsets = [];
  let lastOnsetFrame = -999999;

  for (let i = localWindow; i < frameCount; i++) {
    let localSum = 0;
    for (let j = i - localWindow; j < i; j++) localSum += smoothed[j];
    const localMean = localSum / localWindow;
    const current = smoothed[i];
    const prev = smoothed[i - 1] || 0;

    const strongEnough = current > localMean * 1.35;
    const rising = current > prev * 1.08;
    const separated = (i - lastOnsetFrame) >= minGapFrames;
    if (strongEnough && rising && separated) {
      onsets.push({
        timeSec: (i * frameSize) / sampleRate,
        strength: localMean > 0 ? current / localMean : 1,
      });
      lastOnsetFrame = i;
    }
  }

  const onsetTimes = onsets.map(o => o.timeSec);
  const bpm = estimateBpm(onsetTimes);
  const beatSec = 60 / bpm;
  const quantizeStep = beatSec / 2;

  const notes = [];
  let noteIndex = 0;
  for (const onset of onsets) {
    const quantizedTime = Math.round(onset.timeSec / quantizeStep) * quantizeStep;
    const lane = laneFromStrength(noteIndex, onset.strength);
    notes.push({
      timeMs: Math.max(0, Math.round(quantizedTime * 1000)),
      lane,
    });
    noteIndex++;
  }

  const deduped = [];
  const seen = new Set();
  for (const note of notes) {
    const key = `${note.timeMs}:${note.lane}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(note);
  }

  deduped.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  return {
    bpm,
    notes: deduped,
    durationSeconds: sampleCount / sampleRate,
  };
}

function runCommand(binary, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { ...options });
    const stdoutChunks = [];
    const stderrChunks = [];

    child.stdout?.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr?.on('data', (chunk) => stderrChunks.push(chunk));

    child.on('error', reject);
    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks);
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`Command failed (${binary} ${args.join(' ')}): ${stderr}`));
      }
    });
  });
}

async function cleanupDir(dirPath) {
  try {
    await fs.rm(dirPath, { recursive: true, force: true });
  } catch {
    // no-op
  }
}

app.post(['/yt-to-mp3', '/api/yt-to-mp3'], async (req, res) => {
  const url = (req.body?.url || '').toString();
  if (!url) return res.status(400).json({ error: 'missing url' });
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) return res.status(400).json({ error: 'invalid youtube url' });
  try {
    const infoRaw = await youtubedl(url, {
      dumpSingleJson: true,
      noWarnings: true,
      noCheckCertificates: true,
      preferFreeFormats: true,
      format: 'bestaudio/best',
    });
    const info = typeof infoRaw === 'string' ? JSON.parse(infoRaw) : infoRaw;
    const audioUrl = info?.url || info?.requested_downloads?.[0]?.url;
    if (!audioUrl) return res.status(502).json({ error: 'no audio stream found' });
    return res.json({ title: info?.title || `YouTube ${videoId}`, audioUrl, note: 'yt-dlp' });
  } catch (e) {
    console.error('yt-to-mp3 error', e);
    return res.status(502).json({ error: 'extract failed: ' + (e?.message || e) });
  }
});

async function handleAnalyzeYouTube(req, res) {
  const url = (req.body?.url || req.query?.url || '').toString();
  if (!url) return res.status(400).json({ error: 'missing url' });
  if (!isLikelyYouTubeUrl(url)) return res.status(400).json({ error: 'only youtube urls are supported' });
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) return res.status(400).json({ error: 'invalid youtube url' });

  if (!ffmpegPath) {
    return res.status(500).json({ error: 'ffmpeg binary unavailable on server' });
  }

  const tmpRoot = path.join(os.tmpdir(), `rhythm-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`);
  const outputTemplate = path.join(tmpRoot, '%(id)s.%(ext)s');

  try {
    await fs.mkdir(tmpRoot, { recursive: true });

    // Use yt-dlp for metadata — ytdl-core is blocked by YouTube on Cloud Function IPs
    let title = `YouTube ${videoId}`;
    let sourceDuration = 0;
    try {
      const infoRaw = await youtubedl(url, {
        dumpSingleJson: true,
        noWarnings: true,
        noCheckCertificates: true,
        preferFreeFormats: true,
      });
      const infoData = typeof infoRaw === 'string' ? JSON.parse(infoRaw) : infoRaw;
      title = infoData?.title || title;
      sourceDuration = Number(infoData?.duration || 0);
    } catch (infoErr) {
      console.warn('yt-dlp metadata fetch failed, proceeding without duration check:', infoErr?.message);
    }
    if (sourceDuration > 0 && sourceDuration > MAX_ANALYZE_SECONDS) {
      return res.status(400).json({ error: `video too long (max ${MAX_ANALYZE_SECONDS / 60} minutes)` });
    }

    await youtubedl(url, {
      extractAudio: true,
      audioFormat: 'mp3',
      audioQuality: 0,
      noPlaylist: true,
      output: outputTemplate,
      ffmpegLocation: ffmpegPath,
      preferFreeFormats: true,
      noWarnings: true,
      restrictFilenames: true,
    });

    const files = await fs.readdir(tmpRoot);
    const audioName = files.find((name) =>
      name.endsWith('.mp3') || name.endsWith('.m4a') || name.endsWith('.opus') || name.endsWith('.webm') || name.endsWith('.ogg')
    );
    if (!audioName) {
      return res.status(502).json({ error: 'yt-dlp did not produce audio output. Files: ' + files.join(', ') });
    }
    const mp3Path = path.join(tmpRoot, audioName);

    const ffmpegArgs = [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', mp3Path,
      '-ac', '1',
      '-ar', String(TARGET_SAMPLE_RATE),
      '-f', 's16le',
      'pipe:1',
    ];

    const { stdout: pcmBuffer } = await runCommand(ffmpegPath, ffmpegArgs, { cwd: tmpRoot });
    const beatmap = generateBeatmapFromPcmBuffer(pcmBuffer, TARGET_SAMPLE_RATE);

    return res.json({
      videoId,
      title,
      sourceDurationSeconds: sourceDuration || null,
      durationSeconds: Math.round(beatmap.durationSeconds * 1000) / 1000,
      bpm: beatmap.bpm,
      notes: beatmap.notes,
      noteCount: beatmap.notes.length,
      generatedBy: 'cloudrun-yt-dlp-ffmpeg',
    });
  } catch (e) {
    console.error('analyze error', e);
    const message = typeof e?.message === 'string' ? e.message : 'analyze failed';
    return res.status(502).json({ error: message });
  } finally {
    await cleanupDir(tmpRoot);
  }
}

app.post(['/analyze-youtube', '/api/analyze-youtube'], handleAnalyzeYouTube);
app.post(['/convert-youtube-beatmap', '/api/convert-youtube-beatmap'], handleAnalyzeYouTube);

app.get(['/stream-youtube', '/api/stream-youtube'], async (req, res) => {
  const url = (req.query.url || '').toString();
  if (!url) return res.status(400).send('missing url');
  if (!isLikelyYouTubeUrl(url)) return res.status(400).send('invalid youtube url');

  try {
    res.setHeader('Content-Type', 'audio/mpeg');
    const child = spawn(youtubedl.getPath(), [
      url,
      '--extract-audio',
      '--audio-format', 'mp3',
      '--output', '-',
      '--no-playlist',
      '--ffmpeg-location', ffmpegPath,
      '--quiet',
      '--no-warnings'
    ]);

    child.stdout.pipe(res);
    child.stderr.on('data', (data) => console.error(`stream stderr: ${data}`));
    child.on('close', (code) => {
      if (code !== 0) console.error(`stream exited with code ${code}`);
    });
    
    req.on('close', () => {
      child.kill();
    });
  } catch (e) {
    console.error('stream error', e);
    res.status(500).send('stream failed');
  }
});

// Health
app.get('/_health', (req, res) => res.send('ok'));

// Export for Firebase Functions
const functions = require('firebase-functions');
exports.app = functions
  .runWith({ timeoutSeconds: 540, memory: '1GB' })
  .https
  .onRequest(app);
