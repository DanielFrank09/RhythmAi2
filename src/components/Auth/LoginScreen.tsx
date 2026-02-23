/**
 * LoginScreen — full-screen auth gate shown before the user can access the game.
 *
 * Supports: email/password, Google OAuth, guest (anonymous).
 * In Electron: no guest option — account required for cloud sync.
 * In preview mode: shows a limited "demo" option with the preview banner.
 */
import { useState, useCallback } from 'react';
import {
  signInWithEmail,
  signUpWithEmail,
  signInWithGoogle,
  signInGuest,
  resetPassword,
  firebaseEnabled,
} from '../../firebase';

type AuthMode = 'login' | 'register' | 'forgot-password';

const IS_PREVIEW = import.meta.env.VITE_PREVIEW_MODE === 'true';
const IS_ELECTRON = !!(window as any).electronAPI?.isElectron;

interface LoginScreenProps {
  /** Called after successful authentication */
  onAuthenticated: () => void;
}

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const handleEmailAuth = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError('');
      setLoading(true);
      try {
        if (mode === 'register') {
          if (!displayName.trim()) { setError('Display name is required'); setLoading(false); return; }
          if (password.length < 6) { setError('Password must be at least 6 characters'); setLoading(false); return; }
          await signUpWithEmail(email, password, displayName.trim());
        } else if (mode === 'login') {
          await signInWithEmail(email, password);
        } else {
          await resetPassword(email);
          setResetSent(true);
          setLoading(false);
          return;
        }
        onAuthenticated();
      } catch (err: unknown) {
        const fe = err as { code?: string; message?: string };
        const msgs: Record<string, string> = {
          'auth/email-already-in-use': 'An account with this email already exists',
          'auth/invalid-email': 'Invalid email address',
          'auth/user-not-found': 'No account found with this email',
          'auth/wrong-password': 'Incorrect password',
          'auth/weak-password': 'Password is too weak (min 6 characters)',
          'auth/too-many-requests': 'Too many attempts. Please try again later',
          'auth/invalid-credential': 'Invalid email or password',
        };
        setError(msgs[fe.code ?? ''] ?? fe.message ?? 'Authentication failed');
      } finally {
        setLoading(false);
      }
    },
    [mode, email, password, displayName, onAuthenticated],
  );

  const handleGoogle = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithGoogle();
      onAuthenticated();
    } catch (err: unknown) {
      const fe = err as { code?: string; message?: string };
      if (fe.code !== 'auth/popup-closed-by-user') setError(fe.message ?? 'Google sign-in failed');
    } finally {
      setLoading(false);
    }
  }, [onAuthenticated]);

  const handleGuest = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      await signInGuest();
      onAuthenticated();
    } catch (err: unknown) {
      setError((err as { message?: string }).message ?? 'Guest sign-in failed');
    } finally {
      setLoading(false);
    }
  }, [onAuthenticated]);

  // ── Offline / Firebase not configured ──
  if (!firebaseEnabled) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-gradient-to-br from-gray-950 via-gray-900 to-purple-950">
        <div className="text-center max-w-md mx-4">
          <h1 className="text-4xl font-bold text-white mb-2">🎸 Rhythm AI</h1>
          <p className="text-gray-400 mb-8">Firebase is not configured. Running in offline mode.</p>
          <button
            onClick={onAuthenticated}
            className="px-8 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold transition-colors"
          >
            Continue Offline
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`fixed inset-0 flex items-center justify-center ${
      IS_ELECTRON
        ? 'bg-gradient-to-br from-gray-950 via-indigo-950 to-purple-950'
        : 'bg-gradient-to-br from-gray-950 via-gray-900 to-purple-950'
    }`}>
      {/* Electron: subtle animated background accents */}
      {IS_ELECTRON && (
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-1/4 -left-1/4 w-1/2 h-1/2 rounded-full bg-purple-600/10 blur-3xl animate-pulse" />
          <div className="absolute -bottom-1/4 -right-1/4 w-1/2 h-1/2 rounded-full bg-blue-600/10 blur-3xl animate-pulse" style={{ animationDelay: '1s' }} />
          <div className="absolute top-1/3 right-1/4 w-1/3 h-1/3 rounded-full bg-cyan-600/5 blur-3xl animate-pulse" style={{ animationDelay: '2s' }} />
        </div>
      )}
      <div className="w-full max-w-md mx-4 space-y-6 relative z-10">
        {/* Header */}
        <div className="text-center">
          <h1 className={`font-bold text-white mb-2 ${IS_ELECTRON ? 'text-6xl' : 'text-5xl'}`}>
            {IS_ELECTRON ? '🎸' : '🎸'} Rhythm AI
          </h1>
          {IS_ELECTRON && (
            <p className="text-sm text-purple-300/80 mb-3 tracking-wider uppercase">Desktop Edition</p>
          )}
          <p className="text-gray-400">
            {mode === 'login' && (IS_ELECTRON
              ? 'Sign in to sync your scores across devices.'
              : 'Welcome back! Sign in to sync your scores.')}
            {mode === 'register' && (IS_ELECTRON
              ? 'Create your account to save progress everywhere.'
              : 'Create an account to save your progress.')}
            {mode === 'forgot-password' && "Enter your email and we'll send a reset link."}
          </p>
          {IS_PREVIEW && (
            <p className="mt-2 text-sm text-yellow-400 bg-yellow-400/10 rounded-lg py-1 px-3 inline-block">
              Preview build — Download the full desktop app for the complete experience
            </p>
          )}
        </div>

        {/* Card */}
        <div className={`backdrop-blur border rounded-2xl p-6 shadow-2xl ${
          IS_ELECTRON
            ? 'bg-gray-900/60 border-purple-500/20 shadow-purple-900/20'
            : 'bg-gray-900/80 border-gray-700/50'
        }`}>
          {error && (
            <div className="mb-4 p-3 rounded-lg bg-red-900/40 border border-red-700 text-red-300 text-sm">
              {error}
            </div>
          )}
          {resetSent && mode === 'forgot-password' && (
            <div className="mb-4 p-3 rounded-lg bg-green-900/40 border border-green-700 text-green-300 text-sm">
              Password reset email sent! Check your inbox.
            </div>
          )}

          <form onSubmit={handleEmailAuth} className="space-y-4">
            {mode === 'register' && (
              <input
                type="text"
                placeholder="Display Name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
                autoComplete="name"
              />
            )}

            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
              autoComplete="email"
              required
            />

            {mode !== 'forgot-password' && (
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                required
              />
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-semibold transition-colors"
            >
              {loading
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                    ? 'Create Account'
                    : 'Send Reset Link'}
            </button>
          </form>

          {/* Divider */}
          {mode !== 'forgot-password' && (
            <>
              <div className="flex items-center my-4">
                <div className="flex-1 border-t border-gray-700" />
                <span className="px-3 text-sm text-gray-500">or</span>
                <div className="flex-1 border-t border-gray-700" />
              </div>

              <div className="space-y-3">
                <button
                  onClick={handleGoogle}
                  disabled={loading}
                  className={`w-full py-3 rounded-xl border text-white font-semibold transition-colors flex items-center justify-center gap-2 ${
                    IS_ELECTRON
                      ? 'bg-gray-800/80 hover:bg-gray-700/80 border-purple-500/20 hover:border-purple-500/40'
                      : 'bg-gray-800 hover:bg-gray-700 border-gray-700'
                  }`}
                >
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                  </svg>
                  Continue with Google
                </button>

                {/* Guest option — hidden in Electron (account required for cloud sync) */}
                {!IS_ELECTRON && (
                  <button
                    onClick={handleGuest}
                    disabled={loading}
                    className="w-full py-3 rounded-xl bg-gray-800/50 hover:bg-gray-700/50 border border-gray-700/50 text-gray-400 hover:text-white font-medium transition-colors text-sm"
                  >
                    Continue as Guest
                  </button>
                )}
              </div>
            </>
          )}

          {/* Mode switcher */}
          <div className="mt-4 text-center text-sm text-gray-500">
            {mode === 'login' && (
              <>
                <button onClick={() => { setMode('register'); setError(''); }} className="text-purple-400 hover:text-purple-300">
                  Create an account
                </button>
                <span className="mx-2">·</span>
                <button onClick={() => { setMode('forgot-password'); setError(''); }} className="text-purple-400 hover:text-purple-300">
                  Forgot password?
                </button>
              </>
            )}
            {mode === 'register' && (
              <button onClick={() => { setMode('login'); setError(''); }} className="text-purple-400 hover:text-purple-300">
                Already have an account? Sign in
              </button>
            )}
            {mode === 'forgot-password' && (
              <button onClick={() => { setMode('login'); setError(''); setResetSent(false); }} className="text-purple-400 hover:text-purple-300">
                Back to sign in
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
