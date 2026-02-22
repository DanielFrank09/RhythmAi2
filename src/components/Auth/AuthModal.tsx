import { useState, useCallback } from 'react';
import {
  signInWithEmail,
  signUpWithEmail,
  signInWithGoogle,
  signInGuest,
  resetPassword,
  firebaseEnabled,
} from '../../firebase';
import { FcGoogle } from 'react-icons/fc';
import { HiMail, HiLockClosed, HiUser, HiArrowRight } from 'react-icons/hi';

type AuthMode = 'login' | 'register' | 'forgot-password';

interface AuthModalProps {
  onClose: () => void;
  onSuccess: () => void;
}

export function AuthModal({ onClose, onSuccess }: AuthModalProps) {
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
          if (!displayName.trim()) {
            setError('Display name is required');
            setLoading(false);
            return;
          }
          if (password.length < 6) {
            setError('Password must be at least 6 characters');
            setLoading(false);
            return;
          }
          await signUpWithEmail(email, password, displayName.trim());
        } else if (mode === 'login') {
          await signInWithEmail(email, password);
        } else if (mode === 'forgot-password') {
          await resetPassword(email);
          setResetSent(true);
          setLoading(false);
          return;
        }
        onSuccess();
      } catch (err: unknown) {
        const firebaseError = err as { code?: string; message?: string };
        const errorMessages: Record<string, string> = {
          'auth/email-already-in-use': 'An account with this email already exists',
          'auth/invalid-email': 'Invalid email address',
          'auth/user-not-found': 'No account found with this email',
          'auth/wrong-password': 'Incorrect password',
          'auth/weak-password': 'Password is too weak (min 6 characters)',
          'auth/too-many-requests': 'Too many attempts. Please try again later',
          'auth/invalid-credential': 'Invalid email or password',
        };
        setError(
          errorMessages[firebaseError.code ?? ''] ?? firebaseError.message ?? 'Authentication failed'
        );
      } finally {
        setLoading(false);
      }
    },
    [mode, email, password, displayName, onSuccess]
  );

  const handleGoogleSignIn = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithGoogle();
      onSuccess();
    } catch (err: unknown) {
      const firebaseError = err as { code?: string; message?: string };
      if (firebaseError.code !== 'auth/popup-closed-by-user') {
        setError(firebaseError.message ?? 'Google sign-in failed');
      }
    } finally {
      setLoading(false);
    }
  }, [onSuccess]);

  const handleGuestSignIn = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      await signInGuest();
      onSuccess();
    } catch (err: unknown) {
      const firebaseError = err as { message?: string };
      setError(firebaseError.message ?? 'Guest sign-in failed');
    } finally {
      setLoading(false);
    }
  }, [onSuccess]);

  if (!firebaseEnabled) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
        <div className="bg-gray-900 border border-gray-700 rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl">
          <h2 className="text-xl font-bold text-white mb-4">Offline Mode</h2>
          <p className="text-gray-400 mb-6">
            Firebase is not configured. The app is running in offline mode.
          </p>
          <button
            onClick={onClose}
            className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold transition-colors"
          >
            Continue Offline
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-700 rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl relative">
        {/* Close button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-gray-500 hover:text-white text-2xl leading-none"
          aria-label="Close"
        >
          &times;
        </button>

        {/* Title */}
        <h2 className="text-2xl font-bold text-white mb-1 text-center">
          {mode === 'login' && 'Welcome Back'}
          {mode === 'register' && 'Create Account'}
          {mode === 'forgot-password' && 'Reset Password'}
        </h2>
        <p className="text-gray-400 text-sm text-center mb-6">
          {mode === 'login' && 'Sign in to sync your scores and cosmetics'}
          {mode === 'register' && 'Join Rhythm AI to save your progress'}
          {mode === 'forgot-password' && "Enter your email and we'll send a reset link"}
        </p>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-900/40 border border-red-700 text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* Reset sent confirmation */}
        {resetSent && mode === 'forgot-password' && (
          <div className="mb-4 p-3 rounded-lg bg-green-900/40 border border-green-700 text-green-300 text-sm">
            Password reset email sent! Check your inbox.
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleEmailAuth} className="space-y-4">
          {mode === 'register' && (
            <div className="relative">
              <HiUser className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                type="text"
                placeholder="Display Name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none transition-colors"
                autoComplete="name"
              />
            </div>
          )}

          <div className="relative">
            <HiMail className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none transition-colors"
              autoComplete="email"
              required
            />
          </div>

          {mode !== 'forgot-password' && (
            <div className="relative">
              <HiLockClosed className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none transition-colors"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                required
                minLength={6}
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold transition-colors flex items-center justify-center gap-2"
          >
            {loading ? (
              <span className="animate-spin w-5 h-5 border-2 border-white border-t-transparent rounded-full" />
            ) : (
              <>
                {mode === 'login' && 'Sign In'}
                {mode === 'register' && 'Create Account'}
                {mode === 'forgot-password' && 'Send Reset Link'}
                <HiArrowRight />
              </>
            )}
          </button>
        </form>

        {/* Divider */}
        {mode !== 'forgot-password' && (
          <>
            <div className="flex items-center gap-3 my-5">
              <div className="flex-1 h-px bg-gray-700" />
              <span className="text-gray-500 text-xs uppercase">or</span>
              <div className="flex-1 h-px bg-gray-700" />
            </div>

            {/* Google sign-in */}
            <button
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full py-3 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-white font-medium transition-colors flex items-center justify-center gap-3 disabled:opacity-50"
            >
              <FcGoogle size={20} />
              Continue with Google
            </button>

            {/* Guest sign-in */}
            <button
              onClick={handleGuestSignIn}
              disabled={loading}
              className="w-full mt-3 py-3 rounded-xl bg-gray-800/50 hover:bg-gray-800 border border-gray-800 text-gray-400 hover:text-white font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              Continue as Guest
            </button>
          </>
        )}

        {/* Mode switchers */}
        <div className="mt-5 text-center text-sm">
          {mode === 'login' && (
            <>
              <button
                onClick={() => {
                  setMode('forgot-password');
                  setError('');
                }}
                className="text-gray-500 hover:text-purple-400 transition-colors"
              >
                Forgot password?
              </button>
              <span className="text-gray-700 mx-2">|</span>
              <button
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className="text-purple-400 hover:text-purple-300 transition-colors"
              >
                Create account
              </button>
            </>
          )}
          {mode === 'register' && (
            <button
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className="text-purple-400 hover:text-purple-300 transition-colors"
            >
              Already have an account? Sign in
            </button>
          )}
          {mode === 'forgot-password' && (
            <button
              onClick={() => {
                setMode('login');
                setError('');
                setResetSent(false);
              }}
              className="text-purple-400 hover:text-purple-300 transition-colors"
            >
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
