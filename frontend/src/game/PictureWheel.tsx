import { useEffect, useLayoutEffect, useRef } from 'react';
import coinsArt from '../assets/coins.webp';
import hubArt from '../assets/hub.webp';
import wheelArt from '../assets/wheel.webp';
import { prefersReducedMotion, WheelMotion, type Spin } from './spin';

/** Everything inside the pictured rim: the numbered ring, and the centre turning twice as fast. In front, the coins and chest. */
export function PictureWheel({ spin, resting, now }: { spin: Spin | null; resting: number; now: () => number }) {
  const rotor = useRef<HTMLDivElement>(null);
  const hub = useRef<HTMLImageElement>(null);
  const oval = useRef<HTMLDivElement>(null);
  const motion = useRef<WheelMotion>(null);
  if (!motion.current) {
    motion.current = new WheelMotion();
    motion.current.angle = resting;
  }
  // The wheel turns as a true circle; this presses it into the picture's oval at any screen shape.
  useLayoutEffect(() => {
    const el = oval.current!;
    const frame = el.parentElement!;
    const fit = () => (el.style.transform = `scaleY(${frame.offsetHeight / frame.offsetWidth})`);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(frame);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const reduced = prefersReducedMotion();
    let frame = 0;
    const draw = () => {
      const turn = `rotate(${-motion.current!.update(spin, now(), reduced)}deg)`;
      rotor.current!.style.transform = turn;
      hub.current!.style.transform = turn; // on top of the ring's own turn, so twice the speed
      if (spin && now() < spin.endsAt) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [spin, now]);
  return (
    <>
      <div className="at wheel" style={{ '--x': 285.3, '--y': 57.7, '--w': 386.7, '--h': 292.4 } as React.CSSProperties} aria-hidden>
        <div ref={oval}>
          <div ref={rotor} className="rotor" data-testid="wheel">
            <img ref={hub} className="hub" src={hubArt} alt="" draggable={false} />
            <img src={wheelArt} alt="" draggable={false} />
          </div>
        </div>
      </div>
      <img className="at pointer-events-none max-w-none" style={{ '--x': 280, '--y': 230, '--w': 410, '--h': 130 } as React.CSSProperties} src={coinsArt} alt="" draggable={false} />
    </>
  );
}
