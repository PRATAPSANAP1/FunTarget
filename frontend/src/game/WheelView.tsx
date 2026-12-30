import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { prefersReducedMotion, WheelMotion } from './spin';
import type { WheelProps } from './Wheel3D';

const Wheel3D = lazy(() => import('./Wheel3D'));

let webgl: boolean | undefined;
function hasWebGL() {
  if (webgl === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return webgl;
}

/** Flat wheel for devices without WebGL and while the 3D code downloads. Same motion, same landing angle. */
function FlatWheel({ order, spin, winner, now, idle }: WheelProps) {
  const rotor = useRef<SVGGElement>(null);
  const motion = useRef(new WheelMotion());
  useEffect(() => {
    const reduced = prefersReducedMotion();
    let frame = 0;
    const draw = (t: number) => {
      const angle = idle && !reduced ? t * -0.009 : motion.current.update(spin, now(), reduced);
      rotor.current?.setAttribute('transform', `rotate(${-angle})`);
      if (idle || (spin && now() < spin.endsAt)) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [spin, now, idle]);
  const step = 360 / order.length;
  const p = (deg: number, r: number) => `${Math.sin((deg * Math.PI) / 180) * r} ${-Math.cos((deg * Math.PI) / 180) * r}`;
  return (
    <svg viewBox="-110 -110 220 220" className="h-full w-full" aria-hidden>
      <circle r="104" fill="#a8821f" />
      <circle r="98" fill="#ffd76a" />
      <g ref={rotor}>
        {order.map((n, i) => (
          <g key={n} transform={`rotate(${i * step})`}>
            <path d={`M0 0L${p(-step / 2, 92)}A92 92 0 0 1 ${p(step / 2, 92)}Z`} fill={n === winner ? '#ffb52e' : i % 2 ? '#17120c' : '#a51f18'} stroke="#d4af37" />
            <text y="-62" textAnchor="middle" fontSize="28" fontWeight="900" fontFamily="var(--font-display)" fill={n === winner ? '#1b1404' : '#ffd76a'}>
              {n}
            </text>
          </g>
        ))}
        <circle r="24" fill="#d4af37" />
        <circle r="10" fill="#a51f18" />
      </g>
      <path d="M-9 -108H9L0 -84Z" fill="#ffe08a" stroke="#5a3d0a" />
    </svg>
  );
}

class Fallback extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function WheelView(props: WheelProps) {
  const flat = <FlatWheel {...props} />;
  if (!hasWebGL()) return flat;
  return (
    <Fallback fallback={flat}>
      <Suspense fallback={flat}>
        <Wheel3D {...props} />
      </Suspense>
    </Fallback>
  );
}
