import { useState, useEffect, useCallback } from 'react';
import { 
  doc, 
  setDoc, 
  updateDoc, 
  increment, 
  arrayUnion, 
  onSnapshot,
  runTransaction,
  serverTimestamp
} from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth, db, signInGuest, firebaseEnabled } from '../firebase';

export interface ActiveCosmetics {
  background: string;
  hitText: string;
  noteTrail: string;
  hitZonePulse: string;
}

export interface SongDifficultyRecord {
  bestScore: number;
  bestAccuracy: number;
  bestRank: string;
  totalPlays: number;
}

export interface SongRecord {
  songName: string;
  byDifficulty: Partial<Record<string, SongDifficultyRecord>>;
}

export interface UserProfile {
  displayName: string;
  email: string;
  createdAt: unknown; // Firestore Timestamp or null
  balance: number;
  ownedItems: string[];
  activeCosmetics: ActiveCosmetics;
  songRecords: Record<string, SongRecord>;
}

const DEFAULT_PROFILE: UserProfile = {
  displayName: '',
  email: '',
  createdAt: null,
  balance: 0,
  ownedItems: [],
  activeCosmetics: {
    background: 'bg_default',
    hitText: 'ht_default',
    noteTrail: 'nt_default',
    hitZonePulse: 'hz_default'
  },
  songRecords: {},
};

// LocalStorage fallback keys
const LS_BALANCE = 'credits';
const LS_OWNED = 'ownedItems';
const LS_ACTIVE = 'activeCosmetics';

/** Load profile from localStorage (used as fallback and when Firebase is disabled). */
function loadLocalProfile(): UserProfile {
  try {
    const localBalance = parseInt(localStorage.getItem(LS_BALANCE) || '0', 10);
    const localOwned = JSON.parse(localStorage.getItem(LS_OWNED) || '[]');
    const localActive = JSON.parse(localStorage.getItem(LS_ACTIVE) || JSON.stringify(DEFAULT_PROFILE.activeCosmetics));
    return {
      displayName: '',
      email: '',
      createdAt: null,
      balance: isNaN(localBalance) ? 0 : localBalance,
      ownedItems: Array.isArray(localOwned) ? localOwned : [],
      activeCosmetics: { ...DEFAULT_PROFILE.activeCosmetics, ...localActive },
      songRecords: {},
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function useFirestoreProfile() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine || !firebaseEnabled);

  // 1. Auth & Offline Detection
  useEffect(() => {
    // If Firebase is not configured at all, load from localStorage immediately.
    if (!firebaseEnabled || !auth) {
      setProfile(loadLocalProfile());
      setLoading(false);
      return;
    }

    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
      } else if (!isOffline) {
        try {
          await signInGuest();
        } catch (e) {
          console.error("Failed to sign in guest", e);
          setIsOffline(true); // Fallback to local storage
        }
      }
    });

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      unsubscribe();
    };
  }, [isOffline]);

  // 2. Load Profile (Firestore or LocalStorage)
  useEffect(() => {
    if (!firebaseEnabled || isOffline || !user || !db) {
      setProfile(loadLocalProfile());
      setLoading(false);
      return;
    }

    // Load from Firestore
    const docRef = doc(db, 'users', user.uid);
    
    const unsubscribe = onSnapshot(docRef, (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data() as Partial<UserProfile>;
        const newProfile: UserProfile = {
          displayName: data.displayName ?? user.displayName ?? '',
          email: data.email ?? user.email ?? '',
          createdAt: data.createdAt ?? null,
          balance: data.balance ?? 0,
          ownedItems: data.ownedItems ?? [],
          activeCosmetics: { ...DEFAULT_PROFILE.activeCosmetics, ...(data.activeCosmetics || {}) },
          songRecords: (data.songRecords as Record<string, SongRecord>) ?? {},
        };
        setProfile(newProfile);
        
        // Sync to local storage for offline fallback
        localStorage.setItem(LS_BALANCE, newProfile.balance.toString());
        localStorage.setItem(LS_OWNED, JSON.stringify(newProfile.ownedItems));
        localStorage.setItem(LS_ACTIVE, JSON.stringify(newProfile.activeCosmetics));
      } else {
        // Initialize new user document with expanded schema
        const initialProfile: Record<string, unknown> = {
          ...DEFAULT_PROFILE,
          displayName: user.displayName ?? '',
          email: user.email ?? '',
          createdAt: serverTimestamp(),
        };
        setDoc(docRef, initialProfile).catch(console.error);
      }
      setLoading(false);
    }, (error) => {
      console.error("Firestore snapshot error:", error);
      setIsOffline(true); // Fallback to local storage on error
    });

    return () => unsubscribe();
  }, [user, isOffline]);

  // 3. Actions
  const addCredits = useCallback(async (amount: number) => {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new Error('addCredits(amount) expects a positive integer amount');
    }

    // Optimistic local update
    setProfile(prev => {
      const newBalance = prev.balance + amount;
      localStorage.setItem(LS_BALANCE, newBalance.toString());
      return { ...prev, balance: newBalance };
    });

    if (user && !isOffline && db) {
      try {
        const docRef = doc(db, 'users', user.uid);
        await updateDoc(docRef, {
          balance: increment(amount)
        });
      } catch (e) {
        console.error("Failed to add credits to Firestore", e);
      }
    }
  }, [user, isOffline]);

  const purchaseItem = useCallback(async (itemId: string, cost: number): Promise<boolean> => {
    if (profile.ownedItems.includes(itemId)) return true; // Already owned
    if (profile.balance < cost) return false; // Insufficient funds

    if (!firebaseEnabled || isOffline || !user || !db) {
      // Local-only purchase
      setProfile(prev => {
        if (prev.balance < cost) return prev;
        const newBalance = prev.balance - cost;
        const newOwned = [...prev.ownedItems, itemId];
        
        localStorage.setItem(LS_BALANCE, newBalance.toString());
        localStorage.setItem(LS_OWNED, JSON.stringify(newOwned));
        
        return { ...prev, balance: newBalance, ownedItems: newOwned };
      });
      return true;
    }

    // Firestore Transaction
    try {
      const docRef = doc(db, 'users', user.uid);
      await runTransaction(db, async (transaction) => {
        const docSnap = await transaction.get(docRef);
        if (!docSnap.exists()) throw new Error("Document does not exist!");
        
        const data = docSnap.data();
        const currentBalance = data.balance || 0;
        const currentOwned = data.ownedItems || [];

        if (currentOwned.includes(itemId)) return; // Already owned
        if (currentBalance < cost) throw new Error("Insufficient funds");

        transaction.update(docRef, {
          balance: increment(-cost),
          ownedItems: arrayUnion(itemId)
        });
      });
      return true;
    } catch (e) {
      console.error("Transaction failed: ", e);
      return false;
    }
  }, [user, isOffline, profile.balance, profile.ownedItems]);

  const equipItem = useCallback(async (category: keyof ActiveCosmetics, itemId: string) => {
    // Optimistic local update
    setProfile(prev => {
      const newActive = { ...prev.activeCosmetics, [category]: itemId };
      localStorage.setItem(LS_ACTIVE, JSON.stringify(newActive));
      return { ...prev, activeCosmetics: newActive };
    });

    if (user && !isOffline && db) {
      try {
        const docRef = doc(db, 'users', user.uid);
        await updateDoc(docRef, {
          [`activeCosmetics.${category}`]: itemId
        });
      } catch (e) {
        console.error("Failed to equip item in Firestore", e);
      }
    }
  }, [user, isOffline]);

  /** Update a song record after completing a game */
  const updateSongRecord = useCallback(async (
    songId: string,
    songName: string,
    difficulty: string,
    score: number,
    accuracy: number,
    rank: string,
  ) => {
    // Build the updated record locally
    setProfile(prev => {
      const existing = prev.songRecords[songId];
      const existingDiff = existing?.byDifficulty?.[difficulty];
      const newDiffRecord: SongDifficultyRecord = {
        bestScore: Math.max(score, existingDiff?.bestScore ?? 0),
        bestAccuracy: Math.max(accuracy, existingDiff?.bestAccuracy ?? 0),
        bestRank: rank, // Always update to latest rank (could be smarter)
        totalPlays: (existingDiff?.totalPlays ?? 0) + 1,
      };

      const newSongRecords = {
        ...prev.songRecords,
        [songId]: {
          songName,
          byDifficulty: {
            ...(existing?.byDifficulty ?? {}),
            [difficulty]: newDiffRecord,
          },
        },
      };

      return { ...prev, songRecords: newSongRecords };
    });

    // Persist to Firestore
    if (user && !isOffline && db) {
      try {
        const docRef = doc(db, 'users', user.uid);
        const existing = profile.songRecords[songId]?.byDifficulty?.[difficulty];
        await updateDoc(docRef, {
          [`songRecords.${songId}.songName`]: songName,
          [`songRecords.${songId}.byDifficulty.${difficulty}.bestScore`]:
            Math.max(score, existing?.bestScore ?? 0),
          [`songRecords.${songId}.byDifficulty.${difficulty}.bestAccuracy`]:
            Math.max(accuracy, existing?.bestAccuracy ?? 0),
          [`songRecords.${songId}.byDifficulty.${difficulty}.bestRank`]: rank,
          [`songRecords.${songId}.byDifficulty.${difficulty}.totalPlays`]:
            increment(1),
        });
      } catch (e) {
        console.error("Failed to update song record in Firestore", e);
      }
    }
  }, [user, isOffline, profile.songRecords]);

  return {
    ...profile,
    user,
    addCredits,
    purchaseItem,
    equipItem,
    updateSongRecord,
    loading
  };
}
