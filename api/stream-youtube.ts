import type { VercelRequest, VercelResponse } from '@vercel/node';
import { spawn } from 'child_process';

export const config = {
  maxDuration: 300,
};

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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const url = ((req.query?.url ?? '') as string).toString().trim();
  if (!url) return res.status(400).send('missing url parameter');
  if (!isLikelyYouTubeUrl(url)) return res.status(400).send('only youtube urls are supported');

  let ffmpegPath: string | null = null;
  let ytdlExec: any = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ffmpegPath = require('ffmpeg-static') as string;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ytdlExec = require('youtube-dl-exec');
  } catch (e) {
    return res.status(500).send('server dependencies unavailable');
  }

  if (!ffmpegPath || !ytdlExec) {
    return res.status(500).send('ffmpeg or yt-dlp unavailable on server');
  }

  try {
    res.setHeader('Content-Type', 'audio/mpeg');

    const ytdlpPath: string = ytdlExec.getPath ? ytdlExec.getPath() : ytdlExec.executablePath;

    const child = spawn(ytdlpPath, [
      url,
      '--extract-audio',
      '--audio-format', 'mp3',
      '--audio-quality', '5',
      '--output', '-',
      '--no-playlist',
      '--ffmpeg-location', ffmpegPath,
      '--quiet',
      '--no-warnings',
      '--no-check-certificates',
    ]);

    child.stdout.pipe(res);

    child.stderr.on('data', (data: Buffer) => {
      console.error(`[stream-youtube] stderr: ${data.toString().trim()}`);
    });

    child.on('close', (code: number | null) => {
      if (code !== 0) {
        console.error(`[stream-youtube] yt-dlp exited with code ${code}`);
      }
      if (!res.writableEnded) res.end();
    });

    child.on('error', (err: Error) => {
      console.error('[stream-youtube] spawn error:', err);
      if (!res.headersSent) res.status(500).send('stream failed');
      else res.end();
    });

    req.on('close', () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    });
  } catch (e) {
    console.error('[stream-youtube] error:', e);
    if (!res.headersSent) {
      res.status(500).send(`stream failed: ${(e as Error).message}`);
    }
    res.end();
  }
}
