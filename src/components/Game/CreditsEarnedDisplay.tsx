import { useEffect, useRef, useState } from 'react';
import { RiCoinsLine } from 'react-icons/ri';

interface Props {
  creditsEarned: number;
  onAnimationComplete?: () => void;
}

export function CreditsEarnedDisplay({ creditsEarned, onAnimationComplete }: Props) {
  const [displayedCredits, setDisplayedCredits] = useState(0);
  const [showCoinDrop, setShowCoinDrop] = useState(false);
  const callbackCalledRef = useRef(false);
  // Per-instance flag so each new GameOver mount plays the animation fresh.
  const hasPlayedAnimationRef = useRef(false);

  useEffect(() => {
    callbackCalledRef.current = false;

    if (creditsEarned <= 0) {
      setShowCoinDrop(false);
      setDisplayedCredits(0);
      return;
    }

    if (hasPlayedAnimationRef.current) {
      setShowCoinDrop(false);
      setDisplayedCredits(creditsEarned);
      if (!callbackCalledRef.current) {
        callbackCalledRef.current = true;
        onAnimationComplete?.();
      }
      return;
    }

    let intervalId: number | null = null;
    const durationMs = 1200;
    const tickMs = 30;
    const totalTicks = Math.ceil(durationMs / tickMs);
    let tick = 0;

    setShowCoinDrop(true);
    setDisplayedCredits(0);

    const startTimer = window.setTimeout(() => {
      intervalId = window.setInterval(() => {
        tick += 1;
        const progress = Math.min(1, tick / totalTicks);
        const nextValue = Math.floor(progress * creditsEarned);
        setDisplayedCredits(nextValue);

        if (progress >= 1) {
          if (intervalId !== null) {
            window.clearInterval(intervalId);
          }
          hasPlayedAnimationRef.current = true;
          if (!callbackCalledRef.current) {
            callbackCalledRef.current = true;
            onAnimationComplete?.();
          }
        }
      }, tickMs);
    }, 520);

    return () => {
      window.clearTimeout(startTimer);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [creditsEarned, onAnimationComplete]);

  if (creditsEarned <= 0) {
    return <div className="credits-earned-display credits-earned-display--none">No credits earned</div>;
  }

  return (
    <div className="credits-earned-display" aria-live="polite">
      {showCoinDrop && <div className="credits-earned-display__coin"><RiCoinsLine className="text-yellow-400" /></div>}
      <div className="credits-earned-display__value">+{displayedCredits} credits</div>
    </div>
  );
}
