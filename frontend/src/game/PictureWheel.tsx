import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import ballArt from '../assets/ball.webp';
import coinsArt from '../assets/coins.webp';
import hubArt from '../assets/hub.webp';
import blurArt from '../assets/wheel-blur.webp';
import wheelArt from '../assets/wheel.webp';
import { spinSound } from './sound';
import { BALL_FACES, BALL_STEP, BallMotion, blurAt, prefersReducedMotion, WheelMotion, type Spin } from './spin';

const BALL = 440; // pixels across, in the picture and on the canvas

/** Draws the centre ball turned sideways by an angle. ball.webp holds its four pictures in a row, each as seen from the front; only the middle BALL_STEP degrees of each are used. */
function ballPainter(canvas: HTMLCanvasElement, art: HTMLImageElement) {
  const source = document.createElement('canvas');
  source.width = BALL * 4;
  source.height = BALL;
  const from = source.getContext('2d')!;
  from.drawImage(art, 0, 0);
  const pixels = new Uint32Array(from.getImageData(0, 0, BALL * 4, BALL).data.buffer);
  const ctx = canvas.getContext('2d')!;
  const frame = ctx.createImageData(BALL, BALL);
  const out = new Uint32Array(frame.data.buffer);
  const R = BALL / 2;
  // For every pixel: half the width of its row on the ball, and its longitude in pictures from the left edge of the front one.
  const half = new Float32Array(BALL * BALL);
  const longitude = new Float32Array(BALL * BALL);
  for (let y = 0, i = 0; y < BALL; y++) {
    const row = Math.sqrt(R * R - (y + 0.5 - R) ** 2);
    for (let x = 0; x < BALL; x++, i++) {
      const dx = x + 0.5 - R;
      if (Math.abs(dx) >= row) continue;
      half[i] = row;
      longitude[i] = (Math.asin(dx / row) * 180) / Math.PI / BALL_STEP + 0.5;
    }
  }
  // Where a longitude, 0 to 1 within its picture, lies across that picture: -1 to 1 is the full width of the row.
  const across = Float32Array.from({ length: 2049 }, (_, i) => Math.sin(((i / 2048 - 0.5) * BALL_STEP * Math.PI) / 180));
  const strip = BALL_FACES.map((picture) => picture % 4); // ball.webp holds picture 4 first, then 1, 2 and 3
  return (angle: number) => {
    const turned = angle / BALL_STEP + strip.length; // a whole cycle more, as the left edge may show the picture before the first
    for (let y = 0, i = 0; y < BALL; y++) {
      for (let x = 0; x < BALL; x++, i++) {
        if (!half[i]) continue;
        const u = longitude[i]! + turned;
        const face = Math.floor(u);
        out[i] = pixels[y * BALL * 4 + strip[face % strip.length]! * BALL + Math.min(BALL - 1, Math.floor(R + half[i]! * across[Math.floor((u - face) * 2048)]!))]!;
      }
    }
    ctx.putImageData(frame, 0, 0);
  };
}

/** Inside the pictured rim: the numbered ring turning clockwise, and the centre ball turning sideways. In front, the coins and chest. */
export function PictureWheel({ spin, resting, restingBall, now, blink }: { spin: Spin | null; resting: number; restingBall: number; now: () => number; blink: boolean }) {
  const rotor = useRef<HTMLDivElement>(null);
  const blur = useRef<HTMLImageElement>(null);
  const ball = useRef<HTMLCanvasElement>(null);
  const paint = useRef<((angle: number) => void) | null>(null);
  const oval = useRef<HTMLDivElement>(null);
  const motion = useRef<WheelMotion>(null);
  const latest = useRef(spin);
  const ballMotion = useRef<BallMotion>(null);
  ballMotion.current ??= new BallMotion(restingBall);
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
  const paintBall = useCallback((time: number) => {
    const angle = ballMotion.current!.update(latest.current, time, prefersReducedMotion());
    ball.current!.dataset.angle = String(angle);
    paint.current?.(angle);
  }, []);
  useEffect(() => {
    const art = new Image();
    art.src = ballArt;
    let gone = false;
    void art.decode().then(
      () => {
        if (gone) return;
        paint.current = ballPainter(ball.current!, art);
        paintBall(now());
      },
      () => {}, // the still picture in the hub stays visible
    );
    return () => void (gone = true);
  }, [now, paintBall]);
  useEffect(() => {
    latest.current = spin;
    const reduced = prefersReducedMotion();
    let frame = 0;
    let last: { time: number; angle: number } | null = null;
    const draw = () => {
      const time = now(); // read once, so the last frame is never drawn short of the end
      const angle = motion.current!.update(spin, time, reduced);
      rotor.current!.style.transform = `rotate(${-angle}deg)`;
      const speed = last && time > last.time ? (Math.abs(angle - last.angle) / (time - last.time)) * 1000 : 0;
      blur.current!.style.opacity = String(blurAt(speed));
      last = { time, angle };
      paintBall(time);
      if (spin && time < spin.endsAt) frame = requestAnimationFrame(draw);
    };
    draw();
    const quiet = spin && now() < spin.endsAt ? spinSound(motion.current!.total, spin.startsAt, spin.endsAt, now) : undefined;
    return () => {
      cancelAnimationFrame(frame);
      quiet?.();
    };
  }, [spin, now, paintBall]);
  return (
    <>
      <div className="at wheel" style={{ '--x': 285.3, '--y': 57.7, '--w': 386.7, '--h': 292.4 } as React.CSSProperties} aria-hidden>
        <div ref={oval}>
          <div ref={rotor} className="rotor" data-testid="wheel">
            <img className="hub" src={hubArt} alt="" draggable={false} />
            <img src={wheelArt} alt="" draggable={false} />
            <img ref={blur} src={blurArt} alt="" draggable={false} style={{ opacity: 0 }} />
          </div>
          <div className={`ball3d ${blink ? 'calling' : ''}`}>
            <canvas ref={ball} width={BALL} height={BALL} data-testid="ball" />
          </div>
        </div>
      </div>
      <img className="at pointer-events-none max-w-none" style={{ '--x': 280, '--y': 230, '--w': 410, '--h': 130 } as React.CSSProperties} src={coinsArt} alt="" draggable={false} />
    </>
  );
}
