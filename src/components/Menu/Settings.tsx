import React, { memo, useState, useEffect } from 'react';
import { TargetFPS } from '../../engine/GameEngine';
import { useIsMobile } from '../../hooks/useIsMobile'; // MOBILE: responsive layout

const IS_ELECTRON = !!(window as any).electronAPI?.isElectron;

const HEALTH_BAR_COLOR_OPTIONS: Array<{
  value: 'green' | 'red' | 'blue' | 'yellow' | 'white';
  label: string;
}> = [
  { value: 'green', label: 'Green' },
  { value: 'red', label: 'Red' },
  { value: 'blue', label: 'Blue' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'white', label: 'White' },
];

interface SettingsProps {
  currentFPS: TargetFPS;
  onFPSChange: (fps: TargetFPS) => void;
  keyBindings: string[];
  onKeyBindingsChange: (bindings: string[]) => void;
  musicVolume: number;
  onMusicVolumeChange: (volume: number) => void;
  sfxVolume: number;
  onSfxVolumeChange: (volume: number) => void;
  missDipEnabled: boolean;
  onMissDipEnabledChange: (enabled: boolean) => void;
  ghostKeyEnabled: boolean;
  onGhostKeyEnabledChange: (enabled: boolean) => void;
  healthBarColor: 'green' | 'red' | 'blue' | 'yellow' | 'white';
  onHealthBarColorChange: (color: 'green' | 'red' | 'blue' | 'yellow' | 'white') => void;
  menuLightMode: boolean;
  onMenuLightModeChange: (enabled: boolean) => void;
  // Backtick retry setting (enable/disable pressing ` to instantly retry)
  backtickRetryEnabled: boolean;
  onBacktickRetryChange: (enabled: boolean) => void;
  onClose: () => void;
}

/**
 * Settings panel for configuring game performance options and keybinds.
 * 
 * FPS Options:
 * - 60 FPS: Best for lower-end hardware, most compatible
 * - 100 FPS: Balanced performance and precision (recommended)
 * - 144 FPS: Maximum precision for high-refresh displays
 */
export const Settings: React.FC<SettingsProps> = memo(({ currentFPS, onFPSChange, keyBindings, onKeyBindingsChange, musicVolume, onMusicVolumeChange, sfxVolume, onSfxVolumeChange, missDipEnabled, onMissDipEnabledChange, ghostKeyEnabled, onGhostKeyEnabledChange, healthBarColor, onHealthBarColorChange, menuLightMode, onMenuLightModeChange, backtickRetryEnabled, onBacktickRetryChange, onClose }) => {
  const [editingLane, setEditingLane] = useState<number | null>(null);
  const isMobile = useIsMobile(); // MOBILE: drives all ≤768px layout switches

  // Window mode state (Electron only)
  const [windowMode, setWindowMode] = useState<string>('fullscreen');
  useEffect(() => {
    if (!IS_ELECTRON) return;
    window.electronAPI?.getWindowMode().then(m => setWindowMode(m));
  }, []);
  const handleWindowModeChange = (mode: string) => {
    setWindowMode(mode);
    window.electronAPI?.setWindowMode(mode);
  };

  // MOBILE: hex values for the health bar color swatch picker buttons
  const HEALTH_BAR_SWATCHES: Record<typeof healthBarColor, string> = {
    green:  '#22c55e',
    red:    '#ef4444',
    blue:   '#3b82f6',
    yellow: '#eab308',
    white:  '#f8fafc',
  };

  const fpsOptions = [
    { 
      value: TargetFPS.FPS_60, 
      label: '60 FPS', 
      description: 'Balanced - Works on all displays' 
    },
    { 
      value: TargetFPS.FPS_100, 
      label: '100 FPS', 
      description: 'Recommended - High precision' 
    },
    { 
      value: TargetFPS.FPS_144, 
      label: '144 FPS', 
      description: 'Maximum - For 144Hz+ displays' 
    },
  ];

  return (
    <div className="settings-overlay" onClick={onClose}>
      <div
        className={`settings-panel ${menuLightMode ? 'settings-panel--light' : ''}`}
        onClick={(e) => e.stopPropagation()}
        // MOBILE: override fixed 500px min-width; fluid width capped at 480px; 85vh max-height
        style={{ width: 'min(90vw, 480px)', maxHeight: '85vh', minWidth: 'unset', overflowY: 'auto' }}
      >
        <div className="settings__header">
          <h2 className="settings__title">Settings</h2>
          {/* MOBILE: 44×44px minimum touch target */}
          <button
            className="settings__close"
            onClick={onClose}
            aria-label="Close settings"
            style={{ minHeight: '44px', minWidth: '44px', width: '44px', height: '44px' }}
          >
            ×
          </button>
        </div>

        <div className="settings__section">
          <h3 className="settings__section-title">Game Performance</h3>
          <p className="settings__section-desc">
            Higher FPS provides more precise timing but requires more CPU power.
            Choose based on your display and hardware capabilities.
          </p>

          {/* MOBILE: flex-wrap gives each FPS button equal width across the full row */}
          <div className="settings__fps-options flex flex-wrap">
            {fpsOptions.map((option) => (
              <button
                key={option.value}
                className={`settings__fps-option ${currentFPS === option.value ? 'active' : ''}`}
                onClick={() => onFPSChange(option.value)}
                style={{ flex: '1 1 0' }} // MOBILE: equal flex distribution
              >
                <div className="settings__fps-label">{option.label}</div>
                <div className="settings__fps-desc">{option.description}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Window Mode — Electron only */}
        {IS_ELECTRON && (
          <div className="settings__section">
            <h3 className="settings__section-title">Window Mode</h3>
            <p className="settings__section-desc">
              Choose how the app window is displayed. Changes apply immediately.
            </p>
            <div className="settings__fps-options flex flex-wrap">
              {[
                { value: 'fullscreen', label: 'Fullscreen', description: 'Exclusive fullscreen' },
                { value: 'borderless', label: 'Borderless', description: 'Borderless fullscreen' },
                { value: 'windowed', label: 'Windowed', description: 'Resizable window' },
              ].map((option) => (
                <button
                  key={option.value}
                  className={`settings__fps-option ${windowMode === option.value ? 'active' : ''}`}
                  onClick={() => handleWindowModeChange(option.value)}
                  style={{ flex: '1 1 0' }}
                >
                  <div className="settings__fps-label">{option.label}</div>
                  <div className="settings__fps-desc">{option.description}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="settings__section">
          <h3 className="settings__section-title">Key Bindings</h3>
          <p className="settings__section-desc">
            Click on a lane button below and press any key to set a new binding.
          </p>

          <div className="settings__keybinds">
            {keyBindings.map((key, index) => (
              <KeyBindButton
                key={index}
                lane={index}
                currentKey={key}
                isEditing={editingLane === index}
                onEdit={() => setEditingLane(index)}
                onKeyCapture={(newKey) => {
                  const newBindings = [...keyBindings];
                  newBindings[index] = newKey;
                  onKeyBindingsChange(newBindings);
                  setEditingLane(null);
                }}
                onCancel={() => setEditingLane(null)}
              />
            ))}
          </div>

          <button
            className="settings__reset-btn"
            onClick={() => {
              onKeyBindingsChange(['d', 'f', 'j', 'k']);
              setEditingLane(null);
            }}
          >
            Reset to Default (D F J K)
          </button>
        </div>

        <div className="settings__section">
          <h3 className="settings__section-title">Audio</h3>
          <p className="settings__section-desc">
            Adjust music and hit-beat sound levels. Changes apply immediately.
          </p>

          <div className="settings__audio-controls">
            <div className="settings__audio-row">
              <div className="settings__audio-label">Music Volume</div>
              <input
                className={`settings__audio-slider${isMobile ? ' settings__audio-slider--mobile' : ''}`}
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={musicVolume}
                onChange={(e) => onMusicVolumeChange(Number(e.target.value))}
                style={isMobile ? { height: '24px' } : undefined} // MOBILE: taller track, larger thumb
              />
              <div className="settings__audio-value">{Math.round(musicVolume * 100)}%</div>
            </div>

            <div className="settings__audio-row">
              <div className="settings__audio-label">Perfect Beat Volume</div>
              <input
                className={`settings__audio-slider${isMobile ? ' settings__audio-slider--mobile' : ''}`}
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={sfxVolume}
                onChange={(e) => onSfxVolumeChange(Number(e.target.value))}
                style={isMobile ? { height: '24px' } : undefined} // MOBILE: taller track, larger thumb
              />
              <div className="settings__audio-value">{Math.round(sfxVolume * 100)}%</div>
            </div>

            {/* Perfect-hit sound selection removed */}

            <div className="settings__audio-row">
              <div className="settings__audio-label">Miss Volume Dip</div>
              <label className="settings__audio-toggle-label">
                <input
                  className="settings__audio-checkbox"
                  type="checkbox"
                  checked={missDipEnabled}
                  onChange={(e) => onMissDipEnabledChange(e.target.checked)}
                />
                <span>{missDipEnabled ? 'Enabled' : 'Disabled'}</span>
              </label>
              <div className="settings__audio-value">{missDipEnabled ? 'On' : 'Off'}</div>
            </div>

            <div className="settings__audio-row">
              <div className="settings__audio-label">Ghost Key</div>
              <label className="settings__audio-toggle-label">
                <input
                  className="settings__audio-checkbox"
                  type="checkbox"
                  checked={ghostKeyEnabled}
                  onChange={(e) => onGhostKeyEnabledChange(e.target.checked)}
                />
                <span>{ghostKeyEnabled ? 'Enabled' : 'Disabled'}</span>
              </label>
              <div className="settings__audio-value">{ghostKeyEnabled ? 'On' : 'Off'}</div>
            </div>

            <div className="settings__audio-row">
              <div className="settings__audio-label">Backtick Reset</div>
              <label className="settings__audio-toggle-label">
                <input
                  className="settings__audio-checkbox"
                  type="checkbox"
                  checked={backtickRetryEnabled}
                  onChange={(e) => onBacktickRetryChange(e.target.checked)}
                />
                <span>{backtickRetryEnabled ? 'Enabled' : 'Disabled'}</span>
              </label>
              <div className="settings__audio-value">{backtickRetryEnabled ? 'On' : 'Off'}</div>
            </div>

            {/* MOBILE: swatch buttons replace <select>; flex-wrap to 2 rows on narrow screens */}
            <div className="settings__audio-row" style={{ flexWrap: 'wrap', rowGap: '4px' }}>
              <div className="settings__audio-label">Health Bar Color</div>
              <div className="flex flex-wrap gap-1.5"> {/* MOBILE: wraps naturally to 2 rows */}
                {HEALTH_BAR_COLOR_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    onClick={() => onHealthBarColorChange(option.value)}
                    aria-label={option.label}
                    title={option.label}
                    style={{
                      minWidth:  '44px', // MOBILE: 44px touch target
                      minHeight: '44px', // MOBILE: 44px touch target
                      background: HEALTH_BAR_SWATCHES[option.value],
                      border: healthBarColor === option.value
                        ? '3px solid #fff'
                        : '3px solid transparent',
                      outline: healthBarColor === option.value
                        ? '2px solid rgba(255,255,255,0.55)'
                        : 'none',
                      outlineOffset: '2px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
              <div className="settings__audio-value">{healthBarColor}</div>
            </div>

            <div className="settings__audio-row">
              <div className="settings__audio-label">Menu Light Mode</div>
              <label className="settings__audio-toggle-label">
                <input
                  className="settings__audio-checkbox"
                  type="checkbox"
                  checked={menuLightMode}
                  onChange={(e) => onMenuLightModeChange(e.target.checked)}
                />
                <span>{menuLightMode ? 'Enabled' : 'Disabled'}</span>
              </label>
              <div className="settings__audio-value">{menuLightMode ? 'On' : 'Off'}</div>
            </div>
          </div>
        </div>

        <div className="settings__info">
          <p>
            <strong>Note:</strong> FPS changes take effect when starting a new game.
            The game loop runs at the selected FPS for consistent timing regardless of your display's refresh rate.
          </p>
        </div>
      </div>
    </div>
  );
});

Settings.displayName = 'Settings';

// ── KeyBindButton Component ──────────────────────────────────────────────────

interface KeyBindButtonProps {
  lane: number;
  currentKey: string;
  isEditing: boolean;
  onEdit: () => void;
  onKeyCapture: (key: string) => void;
  onCancel: () => void;
}

const KeyBindButton: React.FC<KeyBindButtonProps> = ({ lane, currentKey, isEditing, onEdit, onKeyCapture, onCancel }) => {
  const laneColors = ['#e74c3c', '#2ecc71', '#3498db', '#f1c40f'];
  const laneNames = ['Lane 1', 'Lane 2', 'Lane 3', 'Lane 4'];

  React.useEffect(() => {
    if (!isEditing) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      
      if (e.key === 'Escape') {
        onCancel();
        return;
      }

      // Capture the key
      const key = e.key.toLowerCase();
      
      // Reject modifier keys alone
      if (['shift', 'control', 'alt', 'meta', 'capslock', 'tab', 'enter'].includes(key)) {
        return;
      }

      onKeyCapture(key);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEditing, onKeyCapture, onCancel]);

  return (
    <div className="keybind-item">
      <div className="keybind-item__label" style={{ color: laneColors[lane] }}>
        {laneNames[lane]}
      </div>
      <button
        className={`keybind-item__button ${isEditing ? 'editing' : ''}`}
        onClick={onEdit}
        disabled={isEditing}
      >
        {isEditing ? 'Press any key...' : currentKey.toUpperCase()}
      </button>
    </div>
  );
};
