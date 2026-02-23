/**
 * LandingPage.tsx
 *
 * Full landing page for the Rhythm AI website preview build.
 * Only renders when VITE_PREVIEW_MODE === 'true'.
 *
 * Sections: Navbar → Hero → Live Demo → Features → How It Works → Footer
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { GamePreview } from './GamePreview';
import { DOWNLOAD_LINKS } from '../../lib/downloadLinks';

// ── Floating notes config ────────────────────────────────────────────
const FLOATING_NOTES = ['♪', '♫', '♩', '♬', '🎵', '🎶'];
const PARTICLE_COUNT = 18;

interface Particle {
  id: number;
  emoji: string;
  left: number;       // %
  delay: number;       // s
  duration: number;    // s
  size: number;        // rem
  opacity: number;
}

function generateParticles(): Particle[] {
  return Array.from({ length: PARTICLE_COUNT }, (_, i) => ({
    id: i,
    emoji: FLOATING_NOTES[i % FLOATING_NOTES.length],
    left: Math.random() * 100,
    delay: Math.random() * 8,
    duration: 6 + Math.random() * 8,
    size: 0.8 + Math.random() * 1.2,
    opacity: 0.08 + Math.random() * 0.15,
  }));
}

// ── Features data ────────────────────────────────────────────────────
const FEATURES = [
  { icon: '🎵', title: 'Any Song Works', desc: 'Drop any MP3 and the AI generates a full beatmap instantly.' },
  { icon: '⚡', title: 'Real-time Multiplayer', desc: 'Challenge friends in live 1v1 matches — no server lag.' },
  { icon: '🏆', title: 'Cloud Scores', desc: 'Your best scores sync to your account and follow you everywhere.' },
  { icon: '🎨', title: 'Customize Everything', desc: 'Unlock note trails, backgrounds, hit effects and more.' },
  { icon: '🔒', title: 'Your Music Stays Yours', desc: 'Songs never leave your device. Zero cloud uploads.' },
  { icon: '🗺️', title: 'Build Your Own Maps', desc: 'The built-in map editor lets you hand-craft beatmaps.' },
];

// ── Steps data ───────────────────────────────────────────────────────
const STEPS = [
  { num: '1', title: 'Download the app', desc: 'Available for Windows, macOS, and Linux.' },
  { num: '2', title: 'Add your songs', desc: 'Drag any MP3 into the library. AI maps it in seconds.' },
  { num: '3', title: 'Play & compete', desc: 'Solo runs or live multiplayer with friends.' },
];

// ── Component ────────────────────────────────────────────────────────

export function LandingPage() {
  const [particles] = useState(generateParticles);
  const demoRef = useRef<HTMLDivElement>(null);

  // Allow the page to scroll — the game app sets html/body/root to height:100%
  // which clips everything. We override it here and restore on unmount.
  useEffect(() => {
    const els = [document.documentElement, document.body];
    const prev = els.map(el => ({ overflow: el.style.overflow, height: el.style.height }));
    els.forEach(el => { el.style.overflow = 'auto'; el.style.height = 'auto'; });
    const root = document.getElementById('root');
    const prevRoot = root ? { overflow: root.style.overflow, height: root.style.height } : null;
    if (root) { root.style.overflow = 'auto'; root.style.height = 'auto'; }
    return () => {
      els.forEach((el, i) => { el.style.overflow = prev[i].overflow; el.style.height = prev[i].height; });
      if (root && prevRoot) { root.style.overflow = prevRoot.overflow; root.style.height = prevRoot.height; }
    };
  }, []);

  const scrollToDemo = useCallback(() => {
    demoRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-game-bg text-game-text overflow-x-hidden">
      {/* ── Floating particles (CSS animated) ─── */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden>
        {particles.map((p) => (
          <span
            key={p.id}
            className="absolute bottom-0 animate-float-up select-none"
            style={{
              left: `${p.left}%`,
              animationDelay: `${p.delay}s`,
              animationDuration: `${p.duration}s`,
              fontSize: `${p.size}rem`,
              opacity: p.opacity,
            }}
          >
            {p.emoji}
          </span>
        ))}
      </div>

      {/* ═══════════════ NAVBAR ═══════════════ */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-game-bg/80 backdrop-blur-md">
        <div className="max-w-6xl mx-auto flex items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2 text-xl font-bold">
            <span className="text-2xl">🎸</span>
            <span className="bg-gradient-to-r from-game-accent to-cyan-300 bg-clip-text text-transparent">
              Rhythm AI
            </span>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={scrollToDemo}
              className="text-sm text-game-muted hover:text-white transition-colors"
            >
              Play Demo
            </button>
            <a
              href={DOWNLOAD_LINKS.releasesPage}
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-game-accent/10 text-game-accent hover:bg-game-accent/20 transition-colors border border-game-accent/20"
            >
              Download
            </a>
          </div>
        </div>
      </nav>

      {/* ═══════════════ HERO ═══════════════ */}
      <section className="relative z-10 flex flex-col items-center justify-center text-center px-6 pt-32 pb-20 min-h-[85vh]">
        <h1 className="text-5xl sm:text-6xl md:text-7xl font-extrabold leading-tight mb-6 max-w-4xl">
          The rhythm game that{' '}
          <span className="bg-gradient-to-r from-game-accent via-cyan-300 to-blue-400 bg-clip-text text-transparent">
            generates itself.
          </span>
        </h1>
        <p className="text-lg sm:text-xl text-game-muted max-w-2xl mb-10 leading-relaxed">
          Drop any MP3. Get a full beatmap in seconds.
          <br className="hidden sm:block" />
          Play solo or challenge a friend in real-time multiplayer.
        </p>

        {/* CTA buttons — Windows is the primary download */}
        <div className="flex flex-col sm:flex-row gap-4 mb-6">
          <a
            href={DOWNLOAD_LINKS.windows}
            className="group relative inline-flex items-center gap-3 px-8 py-4 rounded-xl bg-game-accent text-gray-900 font-bold text-base hover:scale-105 transition-transform shadow-lg shadow-game-accent/30"
          >
            <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
              <path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.549H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801"/>
            </svg>
            Download for Windows
            <span className="absolute inset-0 rounded-xl ring-2 ring-game-accent/0 group-hover:ring-game-accent/40 transition-all" />
          </a>
          <a
            href={DOWNLOAD_LINKS.macArm}
            className="group relative inline-flex items-center gap-3 px-8 py-4 rounded-xl bg-white text-gray-900 font-bold text-base hover:scale-105 transition-transform shadow-lg shadow-white/10"
          >
            <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
              <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/>
            </svg>
            macOS (Apple Silicon)
            <span className="absolute inset-0 rounded-xl ring-2 ring-white/0 group-hover:ring-white/30 transition-all" />
          </a>
          <a
            href={DOWNLOAD_LINKS.macX64}
            className="group relative inline-flex items-center gap-3 px-8 py-4 rounded-xl bg-white/90 text-gray-900 font-bold text-base hover:scale-105 transition-transform shadow-lg shadow-white/10"
          >
            <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
              <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/>
            </svg>
            macOS (Intel)
            <span className="absolute inset-0 rounded-xl ring-2 ring-white/0 group-hover:ring-white/30 transition-all" />
          </a>
          <a
            href={DOWNLOAD_LINKS.linux}
            className="group relative inline-flex items-center gap-3 px-8 py-4 rounded-xl bg-game-surface border border-game-border text-white font-bold text-base hover:scale-105 transition-transform shadow-lg"
          >
            <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12.504 0c-.155 0-.315.008-.48.021-4.226.333-3.105 4.807-3.17 6.298-.076 1.092-.3 1.953-1.05 3.02-.885 1.051-2.127 2.75-2.716 4.521-.278.832-.41 1.684-.287 2.489a.424.424 0 00-.11.135c-.26.268-.45.6-.663.839-.199.199-.485.267-.797.4-.313.136-.658.269-.864.68-.09.189-.136.394-.132.602 0 .199.027.4.055.536.058.399.116.728.04.97-.249.68-.28 1.145-.106 1.484.174.334.535.47.94.601.81.2 1.91.135 2.774.6.926.466 1.866.67 2.616.47.526-.116.97-.464 1.208-.946.587-.003 1.23-.269 2.26-.334.699-.058 1.574.267 2.577.2.025.134.063.198.114.333l.003.003c.391.778 1.113 1.368 1.884 1.43.199.023.4-.002.64-.092.66-.26.869-.6.778-1.202-.046-.268-.1-.396-.156-.543-.258-.673-.377-.862-.257-1.199.042-.09.078-.135.152-.198.09-.07.24-.077.39-.27.197-.32.231-.733.164-1.067-.098-.47-.379-.874-.76-1.15-.04-.032-.08-.06-.12-.09a6.555 6.555 0 00-.108-.792c-.14-.672-.396-1.416-.78-2.148C15.45 9.85 14.988 8.86 14.97 7.632c-.01-.675.122-1.37.598-2.223.21-.39.48-.71.673-1.14.203-.46.24-1.04-.065-1.665C15.73.826 14.673.087 13.523.012a6.95 6.95 0 00-1.02-.012z"/>
            </svg>
            Linux
            <span className="absolute inset-0 rounded-xl ring-2 ring-white/0 group-hover:ring-game-accent/30 transition-all" />
          </a>
        </div>

        <p className="text-xs text-game-muted/60">
          Free to download &nbsp;•&nbsp; No account required to play
        </p>

        {/* Scroll indicator */}
        <div className="absolute bottom-8 animate-bounce text-game-muted/40">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
          </svg>
        </div>
      </section>

      {/* ═══════════════ LIVE DEMO ═══════════════ */}
      <section ref={demoRef} className="relative z-10 px-6 py-20 max-w-5xl mx-auto">
        <div className="text-center mb-10">
          <h2 className="text-3xl sm:text-4xl font-bold mb-3">
            Try it right now —{' '}
            <span className="text-game-accent">no download needed</span>
          </h2>
          <p className="text-game-muted max-w-xl mx-auto">
            This is the real game engine running in your browser on a demo track.
          </p>
        </div>

        <GamePreview />

        {/* CTA below demo */}
        <div className="text-center mt-10">
          <p className="text-game-muted mb-4">Like what you see?</p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <a
              href={DOWNLOAD_LINKS.windows}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-game-accent text-gray-900 font-bold hover:scale-105 transition-transform"
            >
              Download for Windows
            </a>
            <a
              href={DOWNLOAD_LINKS.macArm}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white text-gray-900 font-bold hover:scale-105 transition-transform"
            >
              macOS (Apple Silicon)
            </a>
            <a
              href={DOWNLOAD_LINKS.macX64}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white/90 text-gray-900 font-bold hover:scale-105 transition-transform"
            >
              macOS (Intel)
            </a>
            <a
              href={DOWNLOAD_LINKS.linux}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-game-surface border border-game-border text-white font-bold hover:scale-105 transition-transform"
            >
              Linux
            </a>
          </div>
          <a
            href={DOWNLOAD_LINKS.releasesPage}
            className="inline-block mt-3 text-xs text-game-muted hover:text-white transition-colors"
          >
            View all releases →
          </a>
        </div>
      </section>

      {/* ═══════════════ FEATURES ═══════════════ */}
      <section className="relative z-10 px-6 py-20 max-w-5xl mx-auto">
        <h2 className="text-3xl sm:text-4xl font-bold text-center mb-12">
          Everything you need to{' '}
          <span className="text-game-accent">play your way</span>
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {FEATURES.map(({ icon, title, desc }) => (
            <div
              key={title}
              className="group p-6 rounded-xl bg-game-surface border border-game-border hover:border-game-accent/30 transition-colors"
            >
              <div className="text-3xl mb-3">{icon}</div>
              <h3 className="text-lg font-semibold mb-1 group-hover:text-game-accent transition-colors">{title}</h3>
              <p className="text-sm text-game-muted leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ═══════════════ HOW IT WORKS ═══════════════ */}
      <section className="relative z-10 px-6 py-20 max-w-4xl mx-auto">
        <h2 className="text-3xl sm:text-4xl font-bold text-center mb-12">
          Get started in{' '}
          <span className="text-game-accent">3 steps</span>
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-8">
          {STEPS.map(({ num, title, desc }) => (
            <div key={num} className="text-center">
              <div className="w-12 h-12 rounded-full bg-game-accent/10 border border-game-accent/30 flex items-center justify-center text-game-accent font-bold text-xl mx-auto mb-4">
                {num}
              </div>
              <h3 className="font-semibold text-lg mb-1">{title}</h3>
              <p className="text-sm text-game-muted">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ═══════════════ FOOTER ═══════════════ */}
      <footer className="relative z-10 border-t border-game-border">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between px-6 py-6 gap-4">
          <span className="text-sm text-game-muted">© 2025 Rhythm AI</span>
          <div className="flex items-center gap-4 text-sm">
            <a href={DOWNLOAD_LINKS.windows} className="text-game-muted hover:text-white transition-colors">Windows</a>
            <a href={DOWNLOAD_LINKS.macArm} className="text-game-muted hover:text-white transition-colors">macOS (Apple Silicon)</a>
            <a href={DOWNLOAD_LINKS.macX64} className="text-game-muted hover:text-white transition-colors">macOS (Intel)</a>
            <a href={DOWNLOAD_LINKS.linux} className="text-game-muted hover:text-white transition-colors">Linux</a>
            <a href={DOWNLOAD_LINKS.releasesPage} className="text-game-muted hover:text-white transition-colors">GitHub</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
