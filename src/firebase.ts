import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  updateProfile,
  sendPasswordResetEmail,
  signOut as firebaseSignOut,
  linkWithCredential,
  EmailAuthProvider,
  type Auth,
  type User,
} from 'firebase/auth';
import { getFirestore, enableIndexedDbPersistence, type Firestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Firebase is optional — if no API key is configured the app runs in
// offline/localStorage-only mode (credits & shop still work locally).
const hasConfig = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

if (hasConfig) {
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);

    // Enable offline persistence
    enableIndexedDbPersistence(db).catch((err) => {
      if (err.code === 'failed-precondition') {
        console.warn('Multiple tabs open, persistence can only be enabled in one tab at a time.');
      } else if (err.code === 'unimplemented') {
        console.warn('The current browser does not support all of the features required to enable persistence');
      }
    });
  } catch (e) {
    console.warn('Firebase initialization failed — running in offline mode.', e);
    app = null;
    auth = null;
    db = null;
  }
} else {
  console.info('Firebase credentials not configured — running in offline mode.');
}

export { auth, db };
export const firebaseEnabled = hasConfig && app !== null;

// ── Auth helpers ─────────────────────────────────────────────────────

/** Anonymous sign-in (existing behavior) */
export const signInGuest = async () => {
  if (!auth) return null;
  try {
    const userCredential = await signInAnonymously(auth);
    return userCredential.user;
  } catch (error) {
    console.error("Error signing in anonymously:", error);
    throw error;
  }
};

/** Email/password sign-up */
export const signUpWithEmail = async (email: string, password: string, displayName: string) => {
  if (!auth) throw new Error('Firebase not initialized');
  const userCredential = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(userCredential.user, { displayName });
  return userCredential.user;
};

/** Email/password sign-in */
export const signInWithEmail = async (email: string, password: string) => {
  if (!auth) throw new Error('Firebase not initialized');
  const userCredential = await signInWithEmailAndPassword(auth, email, password);
  return userCredential.user;
};

/** Google OAuth sign-in */
export const signInWithGoogle = async () => {
  if (!auth) throw new Error('Firebase not initialized');
  const provider = new GoogleAuthProvider();
  provider.addScope('profile');
  provider.addScope('email');
  const userCredential = await signInWithPopup(auth, provider);
  return userCredential.user;
};

/** Upgrade an anonymous account to email/password */
export const linkAnonymousToEmail = async (email: string, password: string, displayName: string) => {
  if (!auth?.currentUser) throw new Error('No current user');
  if (!auth.currentUser.isAnonymous) throw new Error('Current user is not anonymous');
  const credential = EmailAuthProvider.credential(email, password);
  const result = await linkWithCredential(auth.currentUser, credential);
  await updateProfile(result.user, { displayName });
  return result.user;
};

/** Send password reset email */
export const resetPassword = async (email: string) => {
  if (!auth) throw new Error('Firebase not initialized');
  await sendPasswordResetEmail(auth, email);
};

/** Sign out */
export const signOut = async () => {
  if (!auth) return;
  await firebaseSignOut(auth);
};

/** Update display name */
export const updateDisplayName = async (displayName: string) => {
  if (!auth?.currentUser) throw new Error('No current user');
  await updateProfile(auth.currentUser, { displayName });
};

/** Get current user */
export const getCurrentUser = (): User | null => {
  return auth?.currentUser ?? null;
};
