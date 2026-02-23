/**
 * Score syncing with Firestore + offline queue.
 *
 * After every completed song run, write the result to Firestore
 * users/{uid}/songRecords. Uses Firestore transactions to only
 * update if the new score beats the old one.
 *
 * Offline: queue the score update and sync when reconnected.
 */

import {
  doc,
  getDoc,
  runTransaction,
  increment,
} from 'firebase/firestore';
import { db, auth, firebaseEnabled } from '../firebase';
import {
  type OfflineScoreEntry,
  enqueueOfflineScore,
  drainOfflineScoreQueue,
  writeOfflineScoreQueue,
  readOfflineScoreQueue,
} from './localSongLibrary';

export interface ScoreSubmission {
  songId: string;
  songName: string;
  difficulty: string;
  score: number;
  maxCombo: number;
  accuracy: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
}

/**
 * Submit a score. Writes to Firestore with a "best-wins" transaction.
 * If offline, enqueues for later sync.
 */
export async function submitScore(submission: ScoreSubmission): Promise<void> {
  const user = auth?.currentUser;
  if (!user || !firebaseEnabled || !db) {
    // Queue offline
    await enqueueOfflineScore({
      ...submission,
      timestamp: Date.now(),
    });
    return;
  }

  try {
    await writeScoreToFirestore(user.uid, submission);
  } catch (err) {
    console.warn('[scoreSync] Firestore write failed, queuing offline', err);
    await enqueueOfflineScore({
      ...submission,
      timestamp: Date.now(),
    });
  }
}

/**
 * Firestore transaction: only update if the new score beats the existing best.
 */
async function writeScoreToFirestore(uid: string, submission: ScoreSubmission): Promise<void> {
  if (!db) return;
  const docRef = doc(db, 'users', uid);

  await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(docRef);
    const data = snap.data() || {};
    const existing =
      data.songRecords?.[submission.songId]?.byDifficulty?.[submission.difficulty];

    const prevBestScore = existing?.bestScore ?? 0;
    const prevBestAccuracy = existing?.bestAccuracy ?? 0;

    // Always increment totalPlays
    const updates: Record<string, unknown> = {
      [`songRecords.${submission.songId}.songName`]: submission.songName,
      [`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.totalPlays`]:
        increment(1),
    };

    // Only update if new score/accuracy is better
    if (submission.score > prevBestScore) {
      updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.bestScore`] =
        submission.score;
    }
    if (submission.accuracy > prevBestAccuracy) {
      updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.bestAccuracy`] =
        submission.accuracy;
      // Update rank when accuracy improves
      updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.bestRank`] =
        computeRank(submission.accuracy);
    }

    // Store best combo
    const prevBestCombo = existing?.bestCombo ?? 0;
    if (submission.maxCombo > prevBestCombo) {
      updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.bestCombo`] =
        submission.maxCombo;
    }

    // Note hit stats (latest)
    updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.lastPerfect`] =
      submission.perfect;
    updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.lastGreat`] =
      submission.great;
    updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.lastGood`] =
      submission.good;
    updates[`songRecords.${submission.songId}.byDifficulty.${submission.difficulty}.lastMiss`] =
      submission.miss;

    transaction.update(docRef, updates);
  });
}

/**
 * Flush any queued offline scores to Firestore.
 * Call this when the app detects it's back online.
 */
export async function syncOfflineScores(): Promise<number> {
  const user = auth?.currentUser;
  if (!user || !firebaseEnabled || !db) return 0;

  const queue = await drainOfflineScoreQueue();
  if (queue.length === 0) return 0;

  let synced = 0;
  const failedEntries: OfflineScoreEntry[] = [];

  for (const entry of queue) {
    try {
      await writeScoreToFirestore(user.uid, {
        songId: entry.songId,
        songName: '', // Name not stored in offline queue — will be a no-op overwrite
        difficulty: entry.difficulty,
        score: entry.score,
        maxCombo: entry.maxCombo,
        accuracy: entry.accuracy,
        perfect: entry.perfect,
        great: entry.great,
        good: entry.good,
        miss: entry.miss,
      });
      synced++;
    } catch (err) {
      console.warn('[scoreSync] Failed to sync offline score, re-queuing', err);
      failedEntries.push(entry);
    }
  }

  // Re-queue failed entries
  if (failedEntries.length > 0) {
    const currentQueue = await readOfflineScoreQueue();
    await writeOfflineScoreQueue([...currentQueue, ...failedEntries]);
  }

  return synced;
}

/** Compute rank from accuracy percentage (0–100). */
function computeRank(accuracy: number): string {
  if (accuracy >= 100) return 'SS';
  if (accuracy >= 95) return 'S';
  if (accuracy >= 90) return 'A';
  if (accuracy >= 80) return 'B';
  if (accuracy >= 70) return 'C';
  if (accuracy >= 60) return 'D';
  return 'F';
}

// ── Cloud record types ───────────────────────────────────────────────

export interface CloudDifficultyRecord {
  bestScore: number;
  bestAccuracy: number;
  bestRank?: string;
  bestCombo?: number;
  totalPlays?: number;
}

export interface CloudSongRecord {
  songName?: string;
  byDifficulty?: Record<string, CloudDifficultyRecord>;
}

/**
 * Fetch all song records from Firestore for the current user.
 * Returns a map of songId → { songName, byDifficulty }.
 * Returns empty object if offline / not logged in / no data.
 */
export async function fetchCloudRecords(): Promise<Record<string, CloudSongRecord>> {
  const user = auth?.currentUser;
  if (!user || !firebaseEnabled || !db) return {};

  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists()) return {};
    const data = snap.data();
    const songRecords = data?.songRecords;
    if (!songRecords || typeof songRecords !== 'object') return {};
    return songRecords as Record<string, CloudSongRecord>;
  } catch (err) {
    console.warn('[scoreSync] fetchCloudRecords failed', err);
    return {};
  }
}

// ── Auto-sync on reconnect ───────────────────────────────────────────
let syncListenerAttached = false;

export function attachOnlineListener(): void {
  if (syncListenerAttached) return;
  syncListenerAttached = true;

  window.addEventListener('online', async () => {
    const count = await syncOfflineScores();
    if (count > 0) {
      console.log(`[scoreSync] Synced ${count} offline score(s)`);
    }
  });
}
