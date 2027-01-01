import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import ballArt from '../assets/ball.webp';
import coinsArt from '../assets/coins.webp';
import hubArt from '../assets/hub.webp';
import blurArt from '../assets/wheel-blur.webp';
import wheelArt from '../assets/wheel.webp';
import { spinSound } from './sound';
import { BALL_FACES, BALL_STEP, BallMotion, blurAt, prefersReducedMotion, SpinClock, WheelMotion, type Spin } from './spin';

const BALL = 440; // pixels across, in the picture and on the canvas
const COLUMNS = 600; // steps of longitude in one picture, a little finer than the canvas shows

/** Draws the centre ball turned sideways by an angle. ball.webp holds its four pictures in a row, each as seen from the front; only the middle BALL_STEP degrees of each are used. */
function ballPainter(canvas: HTMLCanvasElement, art: HTMLImageElement) {
  const source = document.createElement('canvas');
  source.width = BALL * 4;
  source.height = BALL;
  const from = source.getContext('2d', { willReadFrequently: true })!;
  from.drawImage(art, 0, 0);
  const pixels = new Uint32Array(from.getImageData(0, 0, BALL * 4, BALL).data.buffer);
  const ctx = canvas.getContext('2d')!;
  const frame = ctx.createImageData(BALL, BALL);
  const out = new Uint32Array(frame.data.buffer);
  const R = BALL / 2;
  // The pictures unrolled: a row for each row of the ball, a column for each step of longitude. One more picture before and two after the cycle, as the edges show those.
  // Done once, so that a frame only copies pixels. Working this out for every frame made the wheel stutter on slower devices.
  const strip = Array.from({ length: BALL_FACES.length + 3 }, (_, i) => BALL_FACES[(i + BALL_FACES.length - 1) % BALL_FACES.length]! % 4); // ball.webp holds picture 4 first, then 1, 2 and 3
  const width = strip.length * COLUMNS;
  const unrolled = new Uint32Array(width * BALL);
  // Where a column lies across its picture: -1 to 1 is the full width of the row.
  const across = Float32Array.from({ length: COLUMNS }, (_, i) => Math.sin((((i + 0.5) / COLUMNS - 0.5) * BALL_STEP * Math.PI) / 180));
  // The pixels on the ball, and where each one's colour is in `unrolled` at angle 0.
  const to = new Uint32Array(BALL * BALL);
  const start = new Uint32Array(BALL * BALL);
  let count = 0;
  for (let y = 0; y < BALL; y++) {
    const half = Math.sqrt(R * R - (y + 0.5 - R) ** 2);
    for (let c = 0; c < COLUMNS; c++) {
      const from = y * BALL * 4 + Math.min(BALL - 1, Math.floor(R + half * across[c]!));
      for (let k = 0; k < strip.length; k++) unrolled[y * width + k * COLUMNS + c] = pixels[from + strip[k]! * BALL]!;
    }
    for (let x = 0; x < BALL; x++) {
      const dx = x + 0.5 - R;
      if (Math.abs(dx) >= half) continue;
      to[count] = y * BALL + x;
      start[count++] = y * width + Math.floor(((Math.asin(dx / half) * 180) / Math.PI / BALL_STEP + 1.5) * COLUMNS);
    }
  }
  return (angle: number) => {
    const turned = Math.round((angle / BALL_STEP) * COLUMNS);
    for (let i = 0; i < count; i++) out[to[i]!] = unrolled[start[i]! + turned]!;
    ctx.putImageData(frame, 0, 0);
  };
}

/** Inside the pictured rim: the numbered ring turning clockwise, and the centre ball turning sideways. In front, the coins and chest. */
export function PictureWheel({ spin, resting, restingBall, now }: { spin: Spin | null; resting: number; restingBall: number; now: () => number }) {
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
    const clock = new SpinClock();
    const draw = (at: number) => {
      const time = clock.at(at, now() - performance.now()); // read once, so the last frame is never drawn short of the end
      const angle = motion.current!.update(spin, time, reduced);
      rotor.current!.style.transform = `rotate(${-angle}deg)`;
      const speed = last && time > last.time ? (Math.abs(angle - last.angle) / (time - last.time)) * 1000 : 0;
      blur.current!.style.opacity = String(blurAt(speed));
      last = { time, angle };
      paintBall(time);
      if (spin && time < spin.endsAt) frame = requestAnimationFrame(draw);
    };
    draw(performance.now());
    const quiet = spin && now() < spin.endsAt ? spinSound(spin.endsAt, now) : undefined;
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
          <div className="ball3d">
            <canvas ref={ball} width={BALL} height={BALL} data-testid="ball" />
          </div>
        </div>
      </div>
      <img className="at pointer-events-none max-w-none" style={{ '--x': 280, '--y': 230, '--w': 410, '--h': 130 } as React.CSSProperties} src={coinsArt} alt="" draggable={false} />
    </>
  );
}
