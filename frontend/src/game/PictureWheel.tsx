import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import ballArt from '../assets/ball.webp';
import coinsArt from '../assets/coins.webp';
import hubArt from '../assets/hub.webp';
import blurArt from '../assets/wheel-blur.webp';
import wheelArt from '../assets/wheel.webp';
import { spinSound } from './sound';
import { BALL_CYCLE, BALL_FACES, BALL_STEP, BallMotion, blurAt, prefersReducedMotion, WheelMotion, type Spin } from './spin';

const BALL = 440; // pixels across, in the picture and on the canvas
const COLUMNS = 600; // steps of longitude in one picture, a little finer than the canvas shows

const STEPS = 200; // straight pieces the ring's turn is given in, too short to tell from a curve

/* For each point of the ball: which picture is there, and where in it. Averaged over the part of the turn since the last frame, as a camera would see it. */
const SHADER = `#version 300 es
precision highp float;
uniform sampler2D art;
uniform int faces[${BALL_FACES.length}];
uniform float turned; // in pictures
uniform float moved;  // half of what it turned since the last frame
out vec4 color;
const float R = ${BALL / 2}.0;
const float STEP = radians(${BALL_STEP}.0);
const int SAMPLES = 8;
void main() {
  float x = gl_FragCoord.x - R;
  float y = R - gl_FragCoord.y;
  float row = sqrt(max(R * R - y * y, 0.0));
  if (abs(x) >= row) discard;
  float at = asin(x / row) / STEP + 0.5 + turned;
  for (int i = 0; i < SAMPLES; i++) {
    float p = at + moved * (float(i) + 0.5) / float(SAMPLES);
    float face = floor(p);
    float across = clamp(R + row * sin((p - face - 0.5) * STEP), 0.5, 2.0 * R - 0.5);
    int n = faces[int(mod(face, ${BALL_FACES.length}.0))];
    color += texture(art, vec2((float(n) + across / (2.0 * R)) / 4.0, (y + R) / (2.0 * R)));
  }
  color /= float(SAMPLES);
}`;
const CORNERS = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`;

/** Draws the ball with the graphics chip, between pixels too, so it turns evenly at any speed. Null where that is not possible. */
function glBallPainter(canvas: HTMLCanvasElement, art: HTMLImageElement) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
  if (!gl) return null;
  let turnedAt: WebGLUniformLocation | null;
  let movedAt: WebGLUniformLocation | null;
  let last: number | undefined;
  const setUp = () => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, CORNERS], [gl.FRAGMENT_SHADER, SHADER]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) console.error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    turnedAt = gl.getUniformLocation(program, 'turned');
    movedAt = gl.getUniformLocation(program, 'moved');
    gl.uniform1iv(gl.getUniformLocation(program, 'faces'), BALL_FACES.map((f) => f % 4)); // ball.webp holds picture 4 first, then 1, 2 and 3
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
  };
  const paint = (angle: number) => {
    const step = last === undefined ? 0 : ((last - angle + BALL_CYCLE * 1.5) % BALL_CYCLE) - BALL_CYCLE / 2; // the angle starts again after a whole cycle
    last = angle;
    gl.uniform1f(turnedAt, angle / BALL_STEP);
    gl.uniform1f(movedAt, Math.abs(step) < BALL_STEP / 4 ? step / BALL_STEP / 2 : 0); // a jump after a pause is not a movement
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  setUp();
  // A phone may take the graphics chip away while the page is in the background.
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    setUp();
    if (last !== undefined) paint(last);
  });
  return paint;
}

/** The same without the graphics chip, for devices that have none to offer. ball.webp holds its four pictures in a row, each as seen from the front; only the middle BALL_STEP degrees of each are used. */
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
  const clock = useRef({ key: '', ahead: 0 }); // of this spin: how far server time is ahead of the page's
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
        paint.current = glBallPainter(ball.current!, art) ?? ballPainter(ball.current!, art);
        paintBall(now());
      },
      () => {}, // the still picture in the hub stays visible
    );
    return () => void (gone = true);
  }, [now, paintBall]);
  useEffect(() => {
    latest.current = spin;
    const reduced = prefersReducedMotion();
    const wheel = motion.current!;
    const duration = spin ? spin.endsAt - spin.startsAt : 0;
    // Set once for a spin. The store corrects its clock with every message, and following that would jerk the wheel.
    if (spin && spin.key !== clock.current.key) clock.current = { key: spin.key, ahead: now() - performance.now() };
    const time = performance.now() + clock.current.ahead;
    const left = spin ? spin.endsAt - time : 0;
    if (spin) wheel.retarget(spin, time); // an administrator changed the number
    // The ring's whole turn is handed to the browser at once, which draws it apart from the page's own work: nothing the page does can make it stutter.
    const angles = spin ? Array.from({ length: STEPS + 1 }, (_, i) => wheel.update(spin, spin.startsAt + (duration * i) / STEPS, reduced)) : [];
    rotor.current!.style.transform = `rotate(${-wheel.angle}deg)`; // where it rests, once the turn is over
    if (!spin || left <= 0) return paintBall(spin?.endsAt ?? now());
    const timing = { duration, fill: 'backwards' } as const;
    const turn = rotor.current!.animate(angles.map((a) => ({ transform: `rotate(${-a}deg)` })), timing);
    const blurs = angles.map((a, i) => blurAt((Math.abs(a - (angles[i - 1] ?? a)) * STEPS * 1000) / duration));
    const fade = blurs.some(Boolean) ? blur.current!.animate(blurs.map((opacity) => ({ opacity })), timing) : undefined;
    turn.currentTime = duration - left;
    if (fade) fade.currentTime = duration - left;
    let frame = 0;
    const draw = () => {
      const time = Number(turn.currentTime); // the ball keeps to the ring's clock
      paintBall(spin.startsAt + time);
      if (time < duration) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      turn.cancel();
      fade?.cancel();
    };
  }, [spin, now, paintBall]);
  // On its own, so that a changed number does not start the sound again.
  const endsAt = spin?.endsAt;
  useEffect(() => (endsAt !== undefined && now() < endsAt ? spinSound(endsAt, now) : undefined), [endsAt, now]);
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
