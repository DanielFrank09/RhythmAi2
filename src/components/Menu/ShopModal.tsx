import React, { useEffect, useRef, useState } from 'react';
import { useIsMobile } from '../../hooks/useIsMobile'; // MOBILE: responsive layout

interface Props {
  onClose: () => void;
}

export const ShopModal: React.FC<Props> = ({ onClose }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({ x: window.innerWidth / 2 - 300, y: window.innerHeight / 2 - 200 }));
  const draggingRef = useRef<{ ox: number; oy: number } | null>(null);
  const isMobile = useIsMobile(); // MOBILE: switches modal from draggable to centred overlay

  useEffect(() => {
    const onMouseMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      setPos((p) => ({ x: p.x + ev.movementX, y: p.y + ev.movementY }));
    };
    const onMouseUp = () => { draggingRef.current = null; };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  useEffect(() => {
    // keep inside viewport
    const onResize = () => {
      setPos((p) => ({ x: Math.min(Math.max(8, p.x), window.innerWidth - 616), y: Math.min(Math.max(8, p.y), window.innerHeight - 416) }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    // MOBILE: full-screen backdrop + centred flex container replaces transparent passthrough
    <div style={isMobile ? {
      position: 'fixed', left: 0, top: 0, right: 0, bottom: 0,
      pointerEvents: 'auto',
      background: 'rgba(0,0,0,0.75)',   // MOBILE: dark backdrop
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 2000,
    } : { position: 'fixed', left: 0, top: 0, right: 0, bottom: 0, pointerEvents: 'none' }}>
      <div
        ref={ref}
        // MOBILE: fluid width, scrollable max-height, no absolute drag position
        style={isMobile ? {
          position: 'relative',
          width: 'min(90vw, 480px)',  // MOBILE: fluid, capped at 480px
          maxHeight: '85vh',          // MOBILE: don't exceed 85% of screen height
          height: 'auto',
          background: 'rgba(12, 18, 28, 0.97)',
          color: 'white',
          borderRadius: 10,
          boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
          pointerEvents: 'auto',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        } : {
          position: 'absolute',
          left: pos.x,
          top: pos.y,
          width: 600,
          height: 360,
          background: 'rgba(12, 18, 28, 0.95)',
          color: 'white',
          borderRadius: 10,
          boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
          pointerEvents: 'auto',
          overflow: 'hidden',
          zIndex: 2000,
        }}
      >
        <div
          ref={headerRef}
          // MOBILE: dragging disabled on touch — header is static
          onMouseDown={isMobile ? undefined : (e) => {
            draggingRef.current = { ox: e.clientX, oy: e.clientY };
            e.preventDefault();
          }}
          style={{
            cursor: isMobile ? 'default' : 'grab', // MOBILE: no drag cursor
            padding: '10px 12px',
            background: 'linear-gradient(90deg, rgba(255,255,255,0.04), rgba(255,255,255,0.02))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0, // MOBILE: header stays fixed height in flex-column layout
          }}
        >
          <div style={{ fontWeight: 700 }}>Shop</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {/* MOBILE: 44×44px minimum touch target */}
            <button onClick={onClose} style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.06)', color: 'white', padding: '6px 8px', borderRadius: 6, minHeight: 44, minWidth: 44 }}>Close</button>
          </div>
        </div>

        {/* MOBILE: flex: 1 lets content area fill remaining height and scroll */}
        <div style={{ padding: 12, height: isMobile ? 'auto' : 'calc(100% - 52px)', flex: isMobile ? '1 1 auto' : undefined, overflow: 'auto' }}>
          <p style={{ marginTop: 6, marginBottom: 12 }}>Welcome to the Shop — buy extra songs and cosmetics here.</p>

          {/* MOBILE: auto-fill with smaller cell minimum for narrow screens */}
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${isMobile ? 120 : 150}px, 1fr))`, gap: 12 }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} style={{ background: 'rgba(255,255,255,0.02)', padding: 10, borderRadius: 8 }}>
                <div style={{ fontWeight: 700 }}>Song Pack {i + 1}</div>
                <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 6 }}>Contains 5 songs and 2 skins.</div>
                <div style={{ marginTop: 8 }}>
                  {/* MOBILE: full-width buy button with 44px touch target */}
                  <button style={{ padding: '6px 8px', borderRadius: 6, background: '#10b981', color: '#042f1f', border: 'none', width: '100%', minHeight: 44 }}>Buy — $1.99</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShopModal;
