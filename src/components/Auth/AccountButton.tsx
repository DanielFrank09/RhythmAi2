/**
 * AccountButton — small header button showing the user's avatar/initial
 * and a dropdown with profile info and sign-out.
 */
import { useState, useRef, useEffect } from 'react';
import { auth, signOut as signOutUser } from '../../firebase';
import { onAuthStateChanged, User } from 'firebase/auth';

interface AccountButtonProps {
  displayName?: string;
  onSignOut?: () => void;
}

export function AccountButton({ displayName, onSignOut }: AccountButtonProps) {
  const [user, setUser] = useState<User | null>(auth?.currentUser ?? null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, setUser);
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  if (!user) return null;

  const name = displayName || user.displayName || user.email?.split('@')[0] || 'Player';
  const initial = name.charAt(0).toUpperCase();
  const isGuest = user.isAnonymous;

  const handleSignOut = async () => {
    setOpen(false);
    try {
      await signOutUser();
      onSignOut?.();
    } catch (err) {
      console.error('Sign out failed:', err);
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="w-9 h-9 rounded-full bg-purple-600 hover:bg-purple-500 flex items-center justify-center text-white font-bold text-sm transition-colors"
        title={name}
      >
        {user.photoURL ? (
          <img src={user.photoURL} alt="" className="w-9 h-9 rounded-full object-cover" />
        ) : (
          initial
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 w-64 bg-gray-900 border border-gray-700 rounded-xl shadow-2xl z-50 overflow-hidden">
          <div className="p-4 border-b border-gray-800">
            <p className="text-white font-semibold truncate">{name}</p>
            {user.email && (
              <p className="text-gray-400 text-xs truncate">{user.email}</p>
            )}
            {isGuest && (
              <span className="mt-1 inline-block text-xs text-yellow-400 bg-yellow-400/10 rounded px-2 py-0.5">
                Guest Account
              </span>
            )}
          </div>
          <div className="p-2">
            <button
              onClick={handleSignOut}
              className="w-full text-left px-3 py-2 rounded-lg text-sm text-red-400 hover:bg-red-900/20 transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
