import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { prefersReducedMotion, WheelMotion, type Spin } from './spin';

export interface WheelProps {
  order: number[];
  spin: Spin | null;
  /** Number to light up, once the result is declared. */
  winner: number | null;
  now: () => number;
  /** Slow endless rotation for decorative use. */
  idle?: boolean;
}

const R = 2.55;
const HUB = 0.78;
const DEPTH = 0.16;
const BULBS = 30;
const SPARKS = 160;
const GOLD = '#d4af37';

function Surroundings() {
  const { gl, scene } = useThree();
  useEffect(() => {
    // Metal needs something to reflect. This studio is generated, so there is nothing to download.
    const pmrem = new THREE.PMREMGenerator(gl);
    const target = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = target.texture;
    scene.environmentIntensity = 0.55;
    return () => {
      scene.environment = null;
      target.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);
  return null;
}

/** The numbers ship as canvas textures, redrawn once the display font has loaded. */
function useNumberTextures(order: number[]) {
  const [fontReady, setFontReady] = useState(false);
  useEffect(() => {
    let live = true;
    document.fonts.load('900 180px "Big Shoulders Display Variable"', '0123456789').then(() => live && setFontReady(true), () => {});
    return () => void (live = false);
  }, []);
  const textures = useMemo(
    () =>
      order.map((n) => {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d')!;
        g.font = '900 216px "Big Shoulders Display Variable", "Arial Narrow", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.lineWidth = 14;
        g.lineJoin = 'round';
        g.strokeStyle = '#1a0c04';
        g.strokeText(String(n), 128, 138);
        const fill = g.createLinearGradient(0, 40, 0, 220);
        fill.addColorStop(0, '#fff6d6');
        fill.addColorStop(0.5, '#ffd76a');
        fill.addColorStop(1, '#d4a02c');
        g.fillStyle = fill;
        g.fillText(String(n), 128, 138);
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        return t;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [order.join(), fontReady],
  );
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);
  return textures;
}

function wedge(count: number) {
  const half = Math.PI / count;
  const up = Math.PI / 2;
  const s = new THREE.Shape();
  s.absarc(0, 0, R, up - half, up + half, false);
  s.absarc(0, 0, HUB * 0.8, up + half, up - half, true);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: DEPTH, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.03, bevelSegments: 2, curveSegments: 14 });
}

function rimGeometry() {
  const p = [[2.56, 0], [2.6, 0.26], [2.68, 0.36], [2.78, 0.36], [2.84, 0.28], [2.98, 0.28], [3.04, 0.36], [3.14, 0.34], [3.2, 0.2], [3.2, -0.12], [2.56, -0.12]];
  return new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 120).rotateX(Math.PI / 2);
}
function hubGeometry() {
  const p = [[0.86, 0.12], [0.86, 0.28], [0.78, 0.36], [0.66, 0.34], [0.6, 0.42], [0.42, 0.6], [0.3, 0.64], [0.28, 0.7], [0, 0.7]];
  return new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 64).rotateX(Math.PI / 2);
}

function Sparks({ winner }: { winner: number | null }) {
  const points = useRef<THREE.Points>(null);
  const age = useRef(Infinity);
  const { geometry, velocity } = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    return { geometry, velocity: new Float32Array(SPARKS * 3) };
  }, []);
  const sprite = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const glow = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(0.25, '#ffe9a8');
    glow.addColorStop(1, '#d4af3700');
    g.fillStyle = glow;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }, []);
  useEffect(() => () => (geometry.dispose(), sprite.dispose()), [geometry, sprite]);

  useEffect(() => {
    if (winner === null || prefersReducedMotion()) return;
    const pos = geometry.attributes.position!.array as Float32Array;
    for (let i = 0; i < SPARKS; i++) {
      // Decoration only. Results never come from the browser.
      const a = Math.random() * Math.PI * 2;
      const v = 0.8 + Math.random() * 3.4;
      pos.set([Math.cos(a) * 0.3, 2 + Math.sin(a) * 0.3, 0.5], i * 3);
      velocity.set([Math.cos(a) * v, Math.sin(a) * v + 1, 0.4 + Math.random() * 2], i * 3);
    }
    age.current = 0;
  }, [winner, geometry, velocity]);

  useFrame((_, dt) => {
    const p = points.current!;
    p.visible = age.current < 2;
    if (!p.visible) return;
    const step = Math.min(dt, 0.05);
    age.current += step;
    const attr = geometry.attributes.position as THREE.BufferAttribute;
    const pos = attr.array as Float32Array;
    for (let i = 0; i < SPARKS; i++) {
      velocity[i * 3 + 1]! -= 4 * step;
      for (let k = 0; k < 3; k++) pos[i * 3 + k]! += velocity[i * 3 + k]! * step;
    }
    attr.needsUpdate = true;
    (p.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - age.current / 2);
  });
  return (
    <points ref={points} geometry={geometry} frustumCulled={false} visible={false}>
      <pointsMaterial map={sprite} size={0.22} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

function Wheel({ order, spin, winner, now, idle }: WheelProps) {
  const count = order.length;
  const step = (Math.PI * 2) / count;
  const rotor = useRef<THREE.Group>(null);
  const pointer = useRef<THREE.Group>(null);
  const bulbs = useRef<THREE.InstancedMesh>(null);
  const wedges = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const labels = useRef<(THREE.Mesh | null)[]>([]);
  const motion = useMemo(() => new WheelMotion(), []);
  const reduced = useMemo(prefersReducedMotion, []);
  const invalidate = useThree((s) => s.invalidate);
  const geo = useMemo(() => ({ wedge: wedge(count), rim: rimGeometry(), hub: hubGeometry() }), [count]);
  const textures = useNumberTextures(order);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);

  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    for (let i = 0; i < BULBS; i++) {
      const a = (i / BULBS) * Math.PI * 2;
      bulbs.current!.setMatrixAt(i, m.makeTranslation(Math.cos(a) * 2.91, Math.sin(a) * 2.91, 0.32));
      bulbs.current!.setColorAt(i, new THREE.Color('#ffd76a'));
    }
    bulbs.current!.instanceMatrix.needsUpdate = true;
  }, []);
  // The canvas only draws when something moves, which keeps phones cool between spins.
  useEffect(() => invalidate(), [spin, winner, textures, invalidate]);

  const colour = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const time = now();
    const before = motion.angle;
    const angle = idle && !reduced ? clock.elapsedTime * -9 : motion.update(spin, time, reduced);
    rotor.current!.rotation.z = THREE.MathUtils.degToRad(angle);
    const speed = Math.abs(angle - before);
    const spinning = !!spin && time < spin.endsAt;

    // The pointer ticks as segment pins pass under it.
    const phase = (((angle + 180 / count) % (360 / count)) + 360 / count) % (360 / count);
    pointer.current!.rotation.z = spinning && speed > 0.02 ? -0.28 * Math.max(0, 1 - phase / 12) : 0;

    const beat = clock.elapsedTime;
    order.forEach((n, i) => {
      const won = n === winner;
      const pulse = won ? 0.9 + 0.35 * Math.sin(beat * 9) : 0;
      wedges.current[i]!.emissiveIntensity = pulse;
      labels.current[i]!.scale.setScalar(won ? 1.12 + 0.1 * pulse : 1);
    });
    for (let i = 0; i < BULBS; i++) {
      const on = winner !== null ? Math.floor(beat * 6 + i) % 2 === 0 : spinning || idle ? (i + Math.floor(beat * 14)) % 5 < 2 : i % 2 === 0;
      bulbs.current!.setColorAt(i, colour.set(on ? '#fff0b8' : '#6b4d14'));
    }
    bulbs.current!.instanceColor!.needsUpdate = true;
    if (idle || spinning || winner !== null) invalidate();
  });

  return (
    <group rotation-x={-0.36}>
      <group ref={rotor}>
        {order.map((n, i) => (
          // Segment i sits i steps clockwise, so a counter-clockwise turn of i steps brings it to the pointer.
          <group key={n} rotation-z={-i * step}>
            <mesh geometry={geo.wedge}>
              <meshStandardMaterial ref={(m) => void (wedges.current[i] = m)} color={i % 2 ? '#0b0805' : '#860f09'} metalness={0} roughness={0.62} envMapIntensity={0.25} emissive="#ff9d00" emissiveIntensity={0} />
            </mesh>
            <mesh ref={(m) => void (labels.current[i] = m)} position={[0, 1.88, DEPTH + 0.05]}>
              <planeGeometry args={[1.12, 1.12]} />
              <meshBasicMaterial map={textures[i]!} transparent toneMapped={false} />
            </mesh>
            <group rotation-z={step / 2}>
              <mesh position={[0, (R + HUB) / 2, DEPTH + 0.03]}>
                <boxGeometry args={[0.045, R - HUB, 0.06]} />
                <meshStandardMaterial color={GOLD} metalness={1} roughness={0.25} />
              </mesh>
              <mesh position={[0, R - 0.1, DEPTH + 0.1]}>
                <sphereGeometry args={[0.07, 16, 12]} />
                <meshStandardMaterial color="#ffe08a" metalness={1} roughness={0.15} />
              </mesh>
            </group>
          </group>
        ))}
        <mesh geometry={geo.hub}>
          <meshStandardMaterial color={GOLD} metalness={1} roughness={0.2} side={THREE.DoubleSide} />
        </mesh>
        <mesh position-z={0.7} scale-z={0.6}>
          <sphereGeometry args={[0.24, 32, 24]} />
          <meshStandardMaterial color="#b3140d" metalness={0.2} roughness={0.08} emissive="#5a0500" />
        </mesh>
      </group>
      <mesh geometry={geo.rim}>
        <meshStandardMaterial color={GOLD} metalness={1} roughness={0.22} side={THREE.DoubleSide} />
      </mesh>
      <instancedMesh ref={bulbs} args={[undefined, undefined, BULBS]}>
        <sphereGeometry args={[0.065, 12, 10]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <group ref={pointer} position={[0, 3.12, 0.5]}>
        <mesh position-y={-0.3} rotation-z={Math.PI} scale-z={0.45}>
          <coneGeometry args={[0.27, 0.85, 4]} />
          <meshStandardMaterial color="#ffe08a" metalness={1} roughness={0.16} />
        </mesh>
        <mesh position={[0, 0.06, 0.05]}>
          <sphereGeometry args={[0.17, 24, 16]} />
          <meshStandardMaterial color="#b3140d" metalness={0.2} roughness={0.1} emissive="#5a0500" />
        </mesh>
      </group>
      <Sparks winner={winner} />
    </group>
  );
}

export default function Wheel3D(props: WheelProps) {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, matchMedia('(pointer: coarse)').matches ? 1.5 : 2]}
      camera={{ position: [0, 0, 11.4], fov: 34 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      // offsetSize ignores the CSS quarter-turn used on upright phones.
      resize={{ offsetSize: true }}
      style={{ pointerEvents: 'none' }}
      aria-hidden
    >
      <Surroundings />
      <directionalLight position={[-3, 5, 7]} intensity={1.9} color="#fff1cf" />
      <pointLight position={[3, -2, 5]} intensity={7} color="#ff7a3c" />
      <Wheel {...props} />
    </Canvas>
  );
}
