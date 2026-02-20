const express = require('express');
const cors = require('cors');
const fetch = (...args) => import('node-fetch').then(({default: f}) => f(...args));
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
  'https://pipedapi.r4fo.com',
  'https://piapi.ggtyler.dev',
  'https://pipedapi.darkness.services',
  'https://watchapi.whatever.social',
  'https://api.piped.projectsegfau.lt',
  'https://pipedapi.in.projectsegfau.lt',
  'https://pipedapi.leptons.xyz',
];

const INVIDIOUS_INSTANCES = [
  'https://vid.puffyan.us',
  'https://invidious.snopyta.org',
  'https://yewtu.be',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.io.lol',
  'https://iv.ggtyler.dev',
  'https://inv.tux.pizza',
];

const COBALT_INSTANCES = [
  'https://api.cobalt.tools',
];

function normalizeBase(url) { return url.replace(/\/+$/, ''); }

/* ─── Dynamic Instance Discovery ─── */

async function getDynamicPipedInstances() {
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch('https://piped-instances.kavin.rocks/', {
      headers: { 'User-Agent': 'RhythmAI/1.0' },
      signal: controller.signal,
    });
    clearTimeout(t);
    if (!resp.ok) return [];
    const data = await resp.json();
    return data
      .filter(i => i.api_url && i.up !== false)
      .map(i => normalizeBase(i.api_url));
  } catch (e) {
    console.log(`dynamic piped discovery failed: ${e.message}`);
    return [];
  }
}

async function getDynamicInvidiousInstances() {
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch('https://api.invidious.io/instances.json?sort_by=health', {
      headers: { 'User-Agent': 'RhythmAI/1.0' },
      signal: controller.signal,
    });
    clearTimeout(t);
    if (!resp.ok) return [];
    const data = await resp.json();
    return data
      .filter(([, info]) => info.type === 'https' && info.api)
      .map(([, info]) => normalizeBase(info.uri))
      .slice(0, 15);
  } catch (e) {
    console.log(`dynamic invidious discovery failed: ${e.message}`);
    return [];
  }
}

/* ─── YouTube Innertube API (direct, what yt-dlp uses internally) ─── */

const INNERTUBE_CLIENTS = [
  {
    name: 'IOS',
    body: {
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '19.29.1',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          hl: 'en',
          gl: 'US',
          osName: 'iPhone',
          osVersion: '17.5.1.21F90',
        }
      },
      contentCheckOk: true,
      racyCheckOk: true,
    },
    ua: 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)',
  },
  {
    name: 'ANDROID',
    body: {
      context: {
        client: {
          clientName: 'ANDROID',
          clientVersion: '19.29.37',
          androidSdkVersion: 30,
          hl: 'en',
          gl: 'US',
          osName: 'Android',
          osVersion: '11',
        }
      },
      contentCheckOk: true,
      racyCheckOk: true,
    },
    ua: 'com.google.android.youtube/19.29.37 (Linux; U; Android 11) gzip',
  },
  {
    name: 'TV_EMBEDDED',
    body: {
      context: {
        client: {
          clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
          clientVersion: '2.0',
          hl: 'en',
          gl: 'US',
        },
        thirdParty: { embedUrl: 'https://www.google.com' },
      },
      contentCheckOk: true,
      racyCheckOk: true,
    },
    ua: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
  },
  {
    name: 'WEB',
    body: {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20240726.00.00',
          hl: 'en',
          gl: 'US',
        }
      },
      contentCheckOk: true,
      racyCheckOk: true,
    },
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },
];

async function getAudioFromInnertube(videoId) {
  for (const client of INNERTUBE_CLIENTS) {
    try {
      const body = { ...client.body, videoId };
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 12000);
      const resp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': client.ua,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(t);
      if (!resp.ok) {
        console.log(`innertube ${client.name}: HTTP ${resp.status}`);
        continue;
      }
      const data = await resp.json();
      const status = data.playabilityStatus?.status;
      if (status !== 'OK') {
        console.log(`innertube ${client.name}: playability=${status} reason=${data.playabilityStatus?.reason || 'none'}`);
        continue;
      }
      // Prefer adaptiveFormats with direct URL (no signatureCipher)
      const formats = (data.streamingData?.adaptiveFormats || [])
        .filter(f => f.mimeType?.startsWith('audio/') && f.url)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      if (formats.length > 0) {
        const best = formats[0];
        console.log(`innertube ${client.name}: got ${formats.length} audio streams, best bitrate=${best.bitrate}`);
        return {
          title: data.videoDetails?.title || `YouTube ${videoId}`,
          audioUrl: best.url,
          duration: parseInt(data.videoDetails?.lengthSeconds || '0', 10),
          mimeType: best.mimeType.split(';')[0],
          source: `innertube:${client.name}`,
        };
      }
      const allFormats = data.streamingData?.adaptiveFormats || [];
      const ciphered = allFormats.filter(f => f.mimeType?.startsWith('audio/') && f.signatureCipher);
      console.log(`innertube ${client.name}: ${allFormats.length} formats, ${ciphered.length} ciphered (unusable), 0 direct`);
    } catch (e) {
      console.log(`innertube ${client.name}: ${e.message}`);
    }
  }
  return null;
}

/* ─── Cobalt API (v10 format) ─── */

async function getAudioFromCobalt(videoId) {
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  for (const cobaltBase of COBALT_INSTANCES) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 15000);
      const r = await fetch(`${cobaltBase}/`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'RhythmAI/1.0',
        },
        body: JSON.stringify({
          url: ytUrl,
          downloadMode: 'audio',
          audioFormat: 'mp3',
        }),
        signal: controller.signal,
      });
      clearTimeout(t);
      if (!r.ok) {
        const body = await r.text().catch(() => '');
        console.log(`cobalt ${cobaltBase}: HTTP ${r.status} ${body.slice(0,200)}`);
        continue;
      }
      const data = await r.json();
      const audioUrl = data.url || data.audio;
      if (audioUrl) {
        console.log(`cobalt ${cobaltBase}: got URL, status=${data.status}`);
        return {
          title: data.filename || `YouTube ${videoId}`,
          audioUrl,
          duration: 0,
          mimeType: 'audio/mpeg',
          source: `cobalt:${cobaltBase}`,
        };
      }
      console.log(`cobalt ${cobaltBase}: no url in response: ${JSON.stringify(data).slice(0,200)}`);
    } catch (e) {
      console.log(`cobalt ${cobaltBase}: ${e.message}`);
    }
  }
  return null;
}

/* ─── Main proxy chain ─── */

async function getAudioInfoFromProxies(videoId) {
  const errors = [];

  // 1. Try YouTube Innertube API first (most reliable, direct to YouTube)
  console.log('Trying YouTube Innertube API...');
  try {
    const innertubeResult = await getAudioFromInnertube(videoId);
    if (innertubeResult) {
      console.log(`Got audio from ${innertubeResult.source}`);
      return innertubeResult;
    }
    errors.push('innertube: no direct audio URLs');
  } catch (e) {
    errors.push(`innertube: ${e.message}`);
  }

  // 2. Try Piped instances
  let pipedCandidates;
  try {
    const dynamic = await getDynamicPipedInstances();
    pipedCandidates = Array.from(new Set([
      ...dynamic,
      ...PIPED_INSTANCES.map(normalizeBase),
    ]));
    console.log(`Trying ${pipedCandidates.length} Piped instances`);
  } catch {
    pipedCandidates = PIPED_INSTANCES.map(normalizeBase);
  }

  for (const base of pipedCandidates) {
    try {
      const url = `${base}/streams/${videoId}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const r = await fetch(url, {
        headers: { 'User-Agent': 'RhythmAI/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!r.ok) {
        errors.push(`piped ${base}: HTTP ${r.status}`);
        continue;
      }
      const data = await r.json();
      const audioStreams = (data.audioStreams || [])
        .filter(s => s.url && s.mimeType && s.mimeType.startsWith('audio/'))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      if (audioStreams.length > 0) {
        console.log(`Got audio from piped ${base}: ${audioStreams.length} streams`);
        return {
          title: data.title || `YouTube ${videoId}`,
          audioUrl: audioStreams[0].url,
          duration: data.duration || 0,
          mimeType: audioStreams[0].mimeType,
          source: `piped:${base}`,
        };
      }
      errors.push(`piped ${base}: no audio streams in response`);
    } catch (e) {
      errors.push(`piped ${base}: ${e.message}`);
    }
  }

  // 3. Try Invidious instances
  let invCandidates;
  try {
    const dynamic = await getDynamicInvidiousInstances();
    invCandidates = Array.from(new Set([
      ...dynamic,
      ...INVIDIOUS_INSTANCES.map(normalizeBase),
    ]));
    console.log(`Trying ${invCandidates.length} Invidious instances`);
  } catch {
    invCandidates = INVIDIOUS_INSTANCES.map(normalizeBase);
  }

  for (const base of invCandidates) {
    try {
      const url = `${base}/api/v1/videos/${videoId}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const r = await fetch(url, {
        headers: { 'User-Agent': 'RhythmAI/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!r.ok) {
        errors.push(`invidious ${base}: HTTP ${r.status}`);
        continue;
      }
      const data = await r.json();
      const audioStreams = (data.adaptiveFormats || [])
        .filter(f => f.type && f.type.startsWith('audio/') && f.url)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      if (audioStreams.length > 0) {
        console.log(`Got audio from invidious ${base}: ${audioStreams.length} streams`);
        return {
          title: data.title || `YouTube ${videoId}`,
          audioUrl: audioStreams[0].url,
          duration: data.lengthSeconds || 0,
          mimeType: audioStreams[0].type.split(';')[0],
          source: `invidious:${base}`,
        };
      }
      errors.push(`invidious ${base}: no audio formats`);
    } catch (e) {
      errors.push(`invidious ${base}: ${e.message}`);
    }
  }

  // 4. Try cobalt.tools as last resort
  console.log('Piped/Invidious failed, trying cobalt.tools...');
  try {
    const cobaltResult = await getAudioFromCobalt(videoId);
    if (cobaltResult) {
      console.log(`Got audio from cobalt: ${cobaltResult.source}`);
      return cobaltResult;
    }
    errors.push('cobalt: no result');
  } catch (e) {
    errors.push(`cobalt: ${e.message}`);
  }

  console.error('All proxy sources failed:', errors.join(' | '));
  return null;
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

/**
 * Analyze raw audio uploaded by the client.
 * Accepts binary audio body (any format ffmpeg can read).
 * Firebase Cloud Functions provides req.rawBody as a Buffer.
 */
app.post(['/analyze-audio', '/api/analyze-audio'], async (req, res) => {
  const title = (req.query.title || 'Uploaded Audio').toString();
  const videoId = (req.query.videoId || '').toString();

  // Firebase Functions provides rawBody; fallback to body if running locally
  const rawBody = req.rawBody || req.body;
  const audioBuffer = Buffer.isBuffer(rawBody) ? rawBody : null;

  if (!audioBuffer || audioBuffer.length === 0) {
    return res.status(400).json({ error: 'no audio data received. Send raw audio bytes with Content-Type: application/octet-stream' });
  }

  console.log(`analyze-audio: received ${audioBuffer.length} bytes, title=${title}, videoId=${videoId}`);

  if (!ffmpegPath) {
    return res.status(500).json({ error: 'ffmpeg binary unavailable on server' });
  }

  const tmpDir = path.join(os.tmpdir(), `rhythm-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  await fs.mkdir(tmpDir, { recursive: true });
  const audioFile = path.join(tmpDir, 'input.audio');

  try {
    await fs.writeFile(audioFile, audioBuffer);

    const ffmpegArgs = [
      '-hide_banner', '-loglevel', 'error',
      '-i', audioFile,
      '-ac', '1',
      '-ar', String(TARGET_SAMPLE_RATE),
      '-f', 's16le',
      'pipe:1',
    ];

    const { stdout: pcmBuffer } = await runCommand(ffmpegPath, ffmpegArgs);
    const beatmap = generateBeatmapFromPcmBuffer(pcmBuffer, TARGET_SAMPLE_RATE);

    return res.json({
      videoId: videoId || undefined,
      title,
      durationSeconds: Math.round(beatmap.durationSeconds * 1000) / 1000,
      bpm: beatmap.bpm,
      notes: beatmap.notes,
      noteCount: beatmap.notes.length,
      generatedBy: 'client-audio-ffmpeg',
    });
  } catch (e) {
    console.error('analyze-audio error', e);
    return res.status(500).json({ error: 'analysis failed: ' + (e?.message || e) });
  } finally {
    await cleanupDir(tmpDir);
  }
});

app.post(['/yt-to-mp3', '/api/yt-to-mp3'], async (req, res) => {
  const url = (req.body?.url || '').toString();
  if (!url) return res.status(400).json({ error: 'missing url' });
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) return res.status(400).json({ error: 'invalid youtube url' });
  try {
    const info = await getAudioInfoFromProxies(videoId);
    if (!info || !info.audioUrl) return res.status(502).json({ error: 'no audio stream found via proxy instances' });
    return res.json({ title: info.title, audioUrl: info.audioUrl, note: info.source });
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

  try {
    // Get audio URL from Piped/Invidious proxy instances
    const info = await getAudioInfoFromProxies(videoId);
    if (!info || !info.audioUrl) {
      return res.status(502).json({ error: 'could not find audio stream via proxy instances' });
    }

    const title = info.title;
    const sourceDuration = info.duration || 0;
    if (sourceDuration > 0 && sourceDuration > MAX_ANALYZE_SECONDS) {
      return res.status(400).json({ error: `video too long (max ${MAX_ANALYZE_SECONDS / 60} minutes)` });
    }

    // Use ffmpeg to download from the audio URL and decode to raw PCM in one step
    const ffmpegArgs = [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', info.audioUrl,
      '-ac', '1',
      '-ar', String(TARGET_SAMPLE_RATE),
      '-f', 's16le',
      'pipe:1',
    ];

    const { stdout: pcmBuffer } = await runCommand(ffmpegPath, ffmpegArgs);
    const beatmap = generateBeatmapFromPcmBuffer(pcmBuffer, TARGET_SAMPLE_RATE);

    return res.json({
      videoId,
      title,
      sourceDurationSeconds: sourceDuration || null,
      durationSeconds: Math.round(beatmap.durationSeconds * 1000) / 1000,
      bpm: beatmap.bpm,
      notes: beatmap.notes,
      noteCount: beatmap.notes.length,
      generatedBy: 'piped-ffmpeg',
    });
  } catch (e) {
    console.error('analyze error', e);
    const message = typeof e?.message === 'string' ? e.message : 'analyze failed';
    return res.status(502).json({ error: message });
  }
}

app.post(['/analyze-youtube', '/api/analyze-youtube'], handleAnalyzeYouTube);
app.post(['/convert-youtube-beatmap', '/api/convert-youtube-beatmap'], handleAnalyzeYouTube);

app.get(['/stream-youtube', '/api/stream-youtube'], async (req, res) => {
  const url = (req.query.url || '').toString();
  if (!url) return res.status(400).send('missing url');
  if (!isLikelyYouTubeUrl(url)) return res.status(400).send('invalid youtube url');
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) return res.status(400).send('invalid youtube url');

  try {
    // Get audio URL from Piped/Invidious
    const info = await getAudioInfoFromProxies(videoId);
    if (!info || !info.audioUrl) {
      return res.status(502).send('no audio stream found');
    }

    // Use ffmpeg to convert to mp3 and stream
    res.setHeader('Content-Type', 'audio/mpeg');
    const child = spawn(ffmpegPath, [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', info.audioUrl,
      '-f', 'mp3',
      '-ab', '128k',
      'pipe:1',
    ]);

    child.stdout.pipe(res);
    child.stderr.on('data', (data) => console.error(`stream stderr: ${data}`));
    child.on('close', (code) => {
      if (code !== 0) console.error(`stream exited with code ${code}`);
      if (!res.writableEnded) res.end();
    });
    child.on('error', (err) => {
      console.error('stream spawn error', err);
      if (!res.headersSent) res.status(500).send('stream failed');
      else res.end();
    });
    
    req.on('close', () => {
      try { child.kill(); } catch {}
    });
  } catch (e) {
    console.error('stream error', e);
    if (!res.headersSent) res.status(500).send('stream failed');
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
