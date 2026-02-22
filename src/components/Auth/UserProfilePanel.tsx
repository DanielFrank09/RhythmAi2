import { useState, useCallback } from 'react';
import { User } from 'firebase/auth';
import {
  signOut,
  updateDisplayName,
  linkAnonymousToEmail,
  firebaseEnabled,
} from '../../firebase';
import { HiUser, HiMail, HiLogout, HiPencil, HiCheck, HiX } from 'react-icons/hi';

interface UserProfilePanelProps {
  user: User | null;
  balance: number;
  onClose: () => void;
  onSignOut: () => void;
}

export function UserProfilePanel({ user, balance, onClose, onSignOut }: UserProfilePanelProps) {
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(user?.displayName ?? '');
  const [upgradeEmail, setUpgradeEmail] = useState('');
  const [upgradePassword, setUpgradePassword] = useState('');
  const [upgradeName, setUpgradeName] = useState('');
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const isAnonymous = user?.isAnonymous ?? true;

  const handleNameSave = useCallback(async () => {
    if (!newName.trim()) return;
    setLoading(true);
    try {
      await updateDisplayName(newName.trim());
      setEditingName(false);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [newName]);

  const handleUpgrade = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError('');
      setLoading(true);
      try {
        if (!upgradeName.trim()) throw new Error('Display name is required');
        if (upgradePassword.length < 6)
          throw new Error('Password must be at least 6 characters');
        await linkAnonymousToEmail(upgradeEmail, upgradePassword, upgradeName.trim());
        setShowUpgrade(false);
      } catch (err: unknown) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [upgradeEmail, upgradePassword, upgradeName]
  );

  const handleSignOut = useCallback(async () => {
    await signOut();
    onSignOut();
  }, [onSignOut]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-700 rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-gray-500 hover:text-white text-2xl leading-none"
          aria-label="Close"
        >
          &times;
        </button>

        {/* Avatar circle */}
        <div className="flex justify-center mb-4">
          <div className="w-20 h-20 rounded-full bg-purple-600/30 border-2 border-purple-500 flex items-center justify-center">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt="Avatar"
                className="w-full h-full rounded-full object-cover"
              />
            ) : (
              <HiUser className="w-10 h-10 text-purple-400" />
            )}
          </div>
        </div>

        {/* Display name */}
        <div className="text-center mb-1">
          {editingName ? (
            <div className="flex items-center justify-center gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="bg-gray-800 border border-gray-700 rounded-lg px-3 py-1 text-white text-center focus:border-purple-500 focus:outline-none"
                autoFocus
              />
              <button
                onClick={handleNameSave}
                disabled={loading}
                className="text-green-400 hover:text-green-300"
              >
                <HiCheck size={20} />
              </button>
              <button
                onClick={() => setEditingName(false)}
                className="text-red-400 hover:text-red-300"
              >
                <HiX size={20} />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2">
              <h3 className="text-xl font-bold text-white">
                {user?.displayName || (isAnonymous ? 'Guest Player' : 'Player')}
              </h3>
              {!isAnonymous && (
                <button
                  onClick={() => setEditingName(true)}
                  className="text-gray-500 hover:text-purple-400"
                >
                  <HiPencil size={16} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Email */}
        {user?.email && (
          <p className="text-gray-500 text-sm text-center mb-4 flex items-center justify-center gap-1">
            <HiMail size={14} />
            {user.email}
          </p>
        )}

        {isAnonymous && (
          <p className="text-yellow-500/80 text-xs text-center mb-4">
            Guest account — progress may be lost if you clear app data
          </p>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 gap-3 mb-6">
          <div className="bg-gray-800/50 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-purple-400">{balance}</div>
            <div className="text-xs text-gray-500 uppercase">Credits</div>
          </div>
          <div className="bg-gray-800/50 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-purple-400">
              {isAnonymous ? 'Guest' : 'Pro'}
            </div>
            <div className="text-xs text-gray-500 uppercase">Account</div>
          </div>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-900/40 border border-red-700 text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* Upgrade anonymous account */}
        {isAnonymous && firebaseEnabled && (
          <>
            {!showUpgrade ? (
              <button
                onClick={() => setShowUpgrade(true)}
                className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold transition-colors mb-3"
              >
                Upgrade to Full Account
              </button>
            ) : (
              <form onSubmit={handleUpgrade} className="space-y-3 mb-3">
                <input
                  type="text"
                  placeholder="Display Name"
                  value={upgradeName}
                  onChange={(e) => setUpgradeName(e.target.value)}
                  className="w-full px-4 py-2 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
                  required
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={upgradeEmail}
                  onChange={(e) => setUpgradeEmail(e.target.value)}
                  className="w-full px-4 py-2 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
                  required
                />
                <input
                  type="password"
                  placeholder="Password (min 6 chars)"
                  value={upgradePassword}
                  onChange={(e) => setUpgradePassword(e.target.value)}
                  className="w-full px-4 py-2 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
                  required
                  minLength={6}
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold disabled:opacity-50"
                  >
                    {loading ? 'Upgrading...' : 'Upgrade'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUpgrade(false)}
                    className="px-4 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-400"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        {/* Sign out */}
        <button
          onClick={handleSignOut}
          className="w-full py-3 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-400 hover:text-white font-medium transition-colors flex items-center justify-center gap-2"
        >
          <HiLogout size={18} />
          Sign Out
        </button>
      </div>
    </div>
  );
}
