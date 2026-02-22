import React, { useState } from 'react';
import { ActiveCosmetics } from '../../hooks/useFirestoreProfile';
import { CiShop } from 'react-icons/ci';
import { RiCoinsLine } from 'react-icons/ri';

export interface ShopItem {
  id: string;
  name: string;
  cost: number;
  preview: string;
}

export interface ShopCategory {
  id: keyof ActiveCosmetics;
  label: string;
  items: ShopItem[];
}

export const SHOP_CATALOG: ShopCategory[] = [
  {
    id: 'background',
    label: 'Backgrounds',
    items: [
      { id: 'bg_default', name: 'Default', cost: 0, preview: 'preview-bg-default' },
      { id: 'bg_neon_city', name: 'Neon City', cost: 150, preview: 'preview-bg-neon-city' },
      { id: 'bg_deep_space', name: 'Deep Space', cost: 200, preview: 'preview-bg-deep-space' },
      { id: 'bg_cherry_blossom', name: 'Cherry Blossom', cost: 175, preview: 'preview-bg-cherry-blossom' },
      { id: 'bg_inferno', name: 'Inferno', cost: 250, preview: 'preview-bg-inferno' },
      { id: 'bg_matrix', name: 'Matrix Rain', cost: 300, preview: 'preview-bg-matrix' },
    ],
  },
  {
    id: 'hitText',
    label: 'Hit Text Style',
    items: [
      { id: 'hit_default', name: 'Default', cost: 0, preview: 'preview-hit-default' },
      { id: 'hit_japanese', name: 'Japanese', cost: 100, preview: 'preview-hit-japanese' },
      { id: 'hit_flame', name: 'Flame Text', cost: 200, preview: 'preview-hit-flame' },
      { id: 'hit_ice', name: 'Ice Crystal', cost: 175, preview: 'preview-hit-ice' },
      { id: 'hit_gold', name: 'Gold Foil', cost: 225, preview: 'preview-hit-gold' },
      { id: 'hit_glitch', name: 'Glitch', cost: 250, preview: 'preview-hit-glitch' },
    ],
  },
  {
    id: 'noteTrail',
    label: 'Note Trails',
    items: [
      { id: 'trail_default', name: 'Default', cost: 0, preview: 'preview-trail-default' },
      { id: 'trail_sparkle', name: 'Sparkle', cost: 125, preview: 'preview-trail-sparkle' },
      { id: 'trail_neon', name: 'Neon Glow', cost: 150, preview: 'preview-trail-neon' },
      { id: 'trail_fire', name: 'Fire', cost: 200, preview: 'preview-trail-fire' },
      { id: 'trail_ghost', name: 'Ghost', cost: 175, preview: 'preview-trail-ghost' },
      { id: 'trail_rainbow', name: 'Rainbow', cost: 300, preview: 'preview-trail-rainbow' },
    ],
  },
  {
    id: 'hitZonePulse',
    label: 'Hit Zone Pulse',
    items: [
      { id: 'hz_default', name: 'Default', cost: 0, preview: 'preview-hz-default' },
      { id: 'hz_shockwave', name: 'Shockwave', cost: 150, preview: 'preview-hz-shockwave' },
      { id: 'hz_ripple', name: 'Ripple', cost: 125, preview: 'preview-hz-ripple' },
      { id: 'hz_flash', name: 'Flash', cost: 100, preview: 'preview-hz-flash' },
      { id: 'hz_bloom', name: 'Bloom', cost: 200, preview: 'preview-hz-bloom' },
    ],
  },
];

export interface ShopModalProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  ownedItems: string[];
  activeCosmetics: ActiveCosmetics;
  onPurchase: (itemId: string, cost: number) => Promise<boolean | void>;
  onEquip: (category: keyof ActiveCosmetics, itemId: string) => void;
}

export const ShopModal: React.FC<ShopModalProps> = ({
  isOpen,
  onClose,
  balance,
  ownedItems,
  activeCosmetics,
  onPurchase,
  onEquip,
}) => {
  const [activeTab, setActiveTab] = useState<keyof ActiveCosmetics>('background');
  const [purchasingId, setPurchasingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePurchase = async (itemId: string, cost: number) => {
    setPurchasingId(itemId);
    try {
      await onPurchase(itemId, cost);
    } catch (error) {
      console.error('Purchase failed:', error);
    } finally {
      setPurchasingId(null);
    }
  };

  const activeCategory = SHOP_CATALOG.find((c) => c.id === activeTab);

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/75 p-4 pointer-events-auto">
      <div className="flex w-full max-w-[640px] max-h-[85vh] flex-col overflow-hidden rounded-xl bg-slate-900 text-white shadow-2xl border border-slate-700">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700 bg-slate-800/50 px-6 py-4 shrink-0">
          <h2 className="text-xl font-bold flex items-center gap-2"><CiShop className="text-2xl text-purple-400" /> Shop</h2>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 rounded-full bg-slate-950 px-4 py-1.5 font-semibold text-yellow-400 border border-yellow-500/30">
              <RiCoinsLine className="text-yellow-400 text-lg" />
              <span>{balance.toLocaleString()}</span>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              aria-label="Close shop"
            >
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 overflow-x-auto border-b border-slate-700 bg-slate-800/30 p-4 shrink-0 scrollbar-hide">
          {SHOP_CATALOG.map((category) => (
            <button
              key={category.id}
              onClick={() => setActiveTab(category.id)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === category.id
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {category.label}
            </button>
          ))}
        </div>

        {/* Item Grid */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {activeCategory?.items.map((item) => {
              const isOwned = item.cost === 0 || ownedItems.includes(item.id);
              const isEquipped = activeCosmetics[activeCategory.id] === item.id;
              const canAfford = balance >= item.cost;
              const isPurchasing = purchasingId === item.id;

              return (
                <div
                  key={item.id}
                  className={`flex flex-col overflow-hidden rounded-lg border bg-slate-800/50 transition-all ${
                    isEquipped ? 'border-blue-500 shadow-md shadow-blue-500/10' : 'border-slate-700 hover:border-slate-600'
                  }`}
                >
                  {/* Preview Area */}
                  <div className="flex h-24 items-center justify-center bg-slate-950 p-2">
                    <div className={`shop-preview ${item.preview}`} />
                  </div>

                  {/* Item Details */}
                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div className="mb-4 flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-slate-100">{item.name}</h3>
                      <span className={`text-sm font-medium flex items-center gap-1 ${item.cost === 0 ? 'text-green-400' : 'text-yellow-400'}`}>
                        {item.cost === 0 ? 'FREE' : <><RiCoinsLine className="text-yellow-400" /> {item.cost}</>}
                      </span>
                    </div>

                    {/* Action Button */}
                    {isEquipped ? (
                      <button
                        disabled
                        className="w-full rounded-md bg-slate-700 py-2 text-sm font-medium text-slate-400 cursor-not-allowed"
                      >
                        Equipped ✓
                      </button>
                    ) : isOwned ? (
                      <button
                        onClick={() => onEquip(activeCategory.id, item.id)}
                        className="w-full rounded-md bg-green-600 py-2 text-sm font-medium text-white hover:bg-green-500 transition-colors"
                      >
                        Equip
                      </button>
                    ) : canAfford ? (
                      <button
                        onClick={() => handlePurchase(item.id, item.cost)}
                        disabled={isPurchasing}
                        className="w-full rounded-md bg-purple-600 py-2 text-sm font-medium text-white hover:bg-purple-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                      >
                        {isPurchasing ? (
                          <>
                            <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            Purchasing...
                          </>
                        ) : (
                          <><RiCoinsLine className="text-yellow-400" /> Buy {item.cost}</>
                        )}
                      </button>
                    ) : (
                      <button
                        disabled
                        className="w-full rounded-md bg-slate-800 py-2 text-sm font-medium text-slate-500 cursor-not-allowed border border-slate-700 flex items-center justify-center gap-1"
                      >
                        🔒 <RiCoinsLine className="text-slate-500" /> {item.cost}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShopModal;
