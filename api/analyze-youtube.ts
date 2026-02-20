import type { VercelRequest, VercelResponse } from '@vercel/node';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

// Lazy-load to avoid bundling issues
let ffmpegStaticPath: string | null = null;
let youtubedl: any = null;

async function getFfmpegPath(): Promise<string | null> {
  if (ffmpegStaticPath !== undefined) return ffmpegStaticPath;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ffmpegStaticPath = require('ffmpeg-static') as string;
  } catch {
    ffmpegStaticPath = null;
  }
  return ffmpegStaticPath;
}

async function getYoutubedl() {
  if (youtubedl) return youtubedl;
  try {
    youtubedl = require('youtube-dl-exec');
  } catch {
    youtubedl = null;
  }
  return youtubedl;
}

export const config = {
  maxDuration: 300,
};

const MAX_ANALYZE_SECONDS = 6 * 60;
const TARGET_SAMPLE_RATE = 22050;
const LANE_COUNT = 4;

function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.split('/').filter(Boolean)[0] ?? '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (u.hostname.includes('youtube.com') || u.hostname.includes('music.youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const segments = u.pathname.split('/').filter(Boolean);
      const markerIndex = segments.findIndex((s) => s === 'shorts' || s === 'embed');
      if (markerIndex >= 0 && segments[markerIndex + 1]) {
        const id = segments[markerIndex + 1];
        return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isLikelyYouTubeUrl(input: string): boolean {
  try {
    const u = new URL(input);
    const host = u.hostname.toLowerCase();
    return (
      host.includes('youtube.com') ||
      host.includes('youtu.be') ||
      host.includes('music.youtube.com')
    );
  } catch {
    return false;
  }
}

function laneFromStrength(index: number, strength: number): number {
  const laneBase = index % LANE_COUNT;
  if (strength > 1.85) return (laneBase + 1) % LANE_COUNT;
  if (strength > 1.45) return (laneBase + 2) % LANE_COUNT;
  return laneBase;
}

function estimateBpm(onsetTimesSec: number[]): number {
  if (!Array.isArray(onsetTimesSec) || onsetTimesSec.length < 8) return 120;
  const intervals: number[] = [];
  for (let i = 1; i < onsetTimesSec.length; i++) {
    const dt = onsetTimesSec[i] - onsetTimesSec[i - 1];
    if (dt > 0.18 && dt < 1.2) intervals.push(dt);
  }
  if (intervals.length < 5) return 120;

  const histogram = new Map<number, number>();
  for (const dt of intervals) {
    let bpm = 60 / dt;
    while (bpm < 80) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    const key = Math.round(bpm);
    histogram.set(key, (histogram.get(key) ?? 0) + 1);
  }

  let best = { bpm: 120, score: -1 };
  for (const [bpm, score] of histogram.entries()) {
    if (score > best.score) best = { bpm, score };
  }
  return Math.max(80, Math.min(180, best.bpm));
}

function generateBeatmapFromPcmBuffer(
  pcmBuffer: Buffer,
  sampleRate = TARGET_SAMPLE_RATE
): { bpm: number; notes: Array<{ timeMs: number; lane: number }>; durationSeconds: number } {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount < sampleRate * 10) {
    return { bpm: 120, notes: [], durationSeconds: sampleCount / sampleRate };
  }

  const frameSize = Math.max(256, Math.floor(sampleRate * 0.02));
  const frameCount = Math.floor(sampleCount / frameSize);
  const energies = new Array<number>(frameCount);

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
  const smoothed = new Array<number>(frameCount);
  let rolling = 0;
  for (let i = 0; i < frameCount; i++) {
    rolling += energies[i];
    if (i >= smoothWindow) rolling -= energies[i - smoothWindow];
    const denom = Math.min(i + 1, smoothWindow);
    smoothed[i] = rolling / denom;
  }

  const localWindow = 25;
  const minGapFrames = Math.floor(0.1 / (frameSize / sampleRate));
  const onsets: Array<{ timeSec: number; strength: number }> = [];
  let lastOnsetFrame = -999999;

  for (let i = localWindow; i < frameCount; i++) {
    let localSum = 0;
    for (let j = i - localWindow; j < i; j++) localSum += smoothed[j];
    const localMean = localSum / localWindow;
    const current = smoothed[i];
    const prev = smoothed[i - 1] ?? 0;

    const strongEnough = current > localMean * 1.35;
    const rising = current > prev * 1.08;
    const separated = i - lastOnsetFrame >= minGapFrames;
    if (strongEnough && rising && separated) {
      onsets.push({
        timeSec: (i * frameSize) / sampleRate,
        strength: localMean > 0 ? current / localMean : 1,
      });
      lastOnsetFrame = i;
    }
  }

  const onsetTimes = onsets.map((o) => o.timeSec);
  const bpm = estimateBpm(onsetTimes);
  const beatSec = 60 / bpm;
  const quantizeStep = beatSec / 2;

  const notes: Array<{ timeMs: number; lane: number }> = [];
  let noteIndex = 0;
  for (const onset of onsets) {
    const quantizedTime = Math.round(onset.timeSec / quantizeStep) * quantizeStep;
    notes.push({
      timeMs: Math.max(0, Math.round(quantizedTime * 1000)),
      lane: laneFromStrength(noteIndex, onset.strength),
    });
    noteIndex++;
  }

  const deduped: Array<{ timeMs: number; lane: number }> = [];
  const seen = new Set<string>();
  for (const note of notes) {
    const key = `${note.timeMs}:${note.lane}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(note);
  }
  deduped.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  return { bpm, notes: deduped, durationSeconds: sampleCount / sampleRate };
}

function runCommand(
  binary: string,
  args: string[],
  options: object = {}
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { ...(options as any) });
    const stdoutChunks: Uint8Array[] = [];
    const stderrChunks: Uint8Array[] = [];
    child.stdout?.on('data', (chunk: Uint8Array) => stdoutChunks.push(chunk));
    child.stderr?.on('data', (chunk: Uint8Array) => stderrChunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code: number) => {
      const stdout = Buffer.concat(stdoutChunks);
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`Command failed (exit ${code}): ${stderr.slice(-800)}`));
      }
    });
  });
}

async function cleanupDir(dirPath: string): Promise<void> {
  try {
    await fs.rm(dirPath, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const url = ((req.body?.url ?? req.query?.url ?? '') as string).toString().trim();
  if (!url) return res.status(400).json({ error: 'missing url' });
  if (!isLikelyYouTubeUrl(url)) return res.status(400).json({ error: 'only youtube urls are supported' });

  const videoId = extractYouTubeVideoId(url);
  if (!videoId) return res.status(400).json({ error: 'invalid youtube url' });

  const ffmpegPath = await getFfmpegPath();
  if (!ffmpegPath) {
    return res.status(500).json({ error: 'ffmpeg binary unavailable on server' });
  }

  const ytdlExec = await getYoutubedl();
  if (!ytdlExec) {
    return res.status(500).json({ error: 'youtube-dl-exec unavailable on server' });
  }

  const tmpRoot = path.join(
    os.tmpdir(),
    `rhythm-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`
  );
  const outputTemplate = path.join(tmpRoot, '%(id)s.%(ext)s');

  try {
    await fs.mkdir(tmpRoot, { recursive: true });

    // Use yt-dlp via youtube-dl-exec to get video info first
    const rawInfo = await ytdlExec(url, {
      dumpSingleJson: true,
      noWarnings: true,
      noCheckCertificates: true,
      preferFreeFormats: true,
      addHeader: ['referer:youtube.com', 'user-agent:googlebot'],
    });

    const infoData = typeof rawInfo === 'string' ? JSON.parse(rawInfo) : rawInfo;
    const title: string = infoData?.title ?? `YouTube ${videoId}`;
    const sourceDuration: number = Number(infoData?.duration ?? 0);

    if (sourceDuration > MAX_ANALYZE_SECONDS) {
      await cleanupDir(tmpRoot);
      return res
        .status(400)
        .json({ error: `video too long (max ${MAX_ANALYZE_SECONDS / 60} minutes)` });
    }

    // Download audio using yt-dlp
    await ytdlExec(url, {
      extractAudio: true,
      audioFormat: 'mp3',
      audioQuality: '5',
      noPlaylist: true,
      output: outputTemplate,
      ffmpegLocation: ffmpegPath,
      preferFreeFormats: true,
      noWarnings: true,
      noCheckCertificates: true,
      restrictFilenames: true,
    });

    const files = await fs.readdir(tmpRoot);
    const audioFile = files.find((name) => name.endsWith('.mp3') || name.endsWith('.m4a') || name.endsWith('.opus') || name.endsWith('.webm'));
    if (!audioFile) {
      return res.status(502).json({ error: 'yt-dlp did not produce an audio file' });
    }
    const audioPath = path.join(tmpRoot, audioFile);

    // Decode to raw PCM with ffmpeg
    const ffmpegArgs = [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', audioPath,
      '-ac', '1',
      '-ar', String(TARGET_SAMPLE_RATE),
      '-f', 's16le',
      'pipe:1',
    ];

    const { stdout: pcmBuffer } = await runCommand(ffmpegPath, ffmpegArgs, { cwd: tmpRoot });
    const beatmap = generateBeatmapFromPcmBuffer(pcmBuffer, TARGET_SAMPLE_RATE);

    return res.status(200).json({
      videoId,
      title,
      sourceDurationSeconds: sourceDuration || null,
      durationSeconds: Math.round(beatmap.durationSeconds * 1000) / 1000,
      bpm: beatmap.bpm,
      notes: beatmap.notes,
      noteCount: beatmap.notes.length,
      generatedBy: 'vercel-yt-dlp-ffmpeg',
    });
  } catch (e) {
    console.error('[analyze-youtube] error:', e);
    const message = e instanceof Error ? e.message : 'analyze failed';
    return res.status(502).json({ error: message });
  } finally {
    await cleanupDir(tmpRoot);
  }
}
