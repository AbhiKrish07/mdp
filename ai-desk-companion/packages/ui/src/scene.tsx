import { Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useQuery } from '@tanstack/react-query';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DeskObject, Snapshot } from '@desk/shared-types';
import { useSim } from '@desk/simulation-client';
import { ErrorState, Loading } from './components';

export const COMPONENTS = [
  'head', 'head_screen', 'torso', 'left_leg', 'right_leg', 'left_foot', 'right_foot', 'left_shoulder', 'right_shoulder',
  'left_upper_arm', 'right_upper_arm', 'left_forearm', 'right_forearm', 'left_gripper', 'right_gripper', 'internals',
] as const;
export type ComponentId = (typeof COMPONENTS)[number];
export type View = 'iso' | 'front' | 'side' | 'top';

export interface SceneOptions {
  wireframe?: boolean; explode?: number; hidden?: ComponentId[]; selected?: ComponentId | null; joints?: boolean;
  collisions?: boolean; xray?: boolean; camera?: 'third' | 'first'; view?: View; viewNonce?: number; facing?: boolean;
}
export interface Transform { position: [number, number, number]; rotationDeg: [number, number, number] }

interface Part { name: string; link: string; color: string; vertexOffset: number; vertexCount: number; indexOffset: number; indexCount: number }
interface Mesh { name: string; link: string; color: string; component: ComponentId; geometry: THREE.BufferGeometry }

export function componentFor(name: string, link: string): ComponentId {
  if (link.endsWith('_internal')) return 'internals';
  if (name.startsWith('Face_')) return 'head_screen';
  return link.replace(/_jaw_[ab]$/, '_gripper') as ComponentId;
}

async function loadMeshes(): Promise<Mesh[]> {
  const [m, b] = await Promise.all([fetch('/assets/robot/robot.json'), fetch('/assets/robot/robot.bin')]);
  if (!m.ok || !b.ok) throw new Error('Robot CAD mesh is unavailable. Run `npm run mesh` and restart the API.');
  const parts: Part[] = (await m.json()).parts;
  const buf = await b.arrayBuffer();
  return parts.filter((p) => !p.name.startsWith('Face_Eye')).map((p) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf.slice(p.vertexOffset, p.vertexOffset + p.vertexCount * 12)), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf.slice(p.indexOffset, p.indexOffset + p.indexCount * 4)), 1));
    return { name: p.name, link: p.link, color: p.color, component: componentFor(p.name, p.link), geometry: toCreasedNormals(g, 0.65) };
  });
}

const rad = THREE.MathUtils.degToRad;
const EXPLODE: Partial<Record<string, [number, number, number]>> = {
  head: [0, 0, 70], head_internal: [0, 75, 70], torso_internal: [0, 80, 0], left_leg: [28, 0, -30], right_leg: [-28, 0, -30],
  left_foot: [40, 0, -60], right_foot: [-40, 0, -60], left_shoulder: [35, 0, 0], right_shoulder: [-35, 0, 0],
  left_upper_arm: [60, -10, 10], right_upper_arm: [-60, -10, 10],
};

function Links({ meshes, link, origin, opts, onSelect }: { meshes: Mesh[]; link: string; origin: [number, number, number]; opts: SceneOptions; onSelect?: (c: ComponentId) => void }) {
  const f = opts.explode ?? 0;
  const e = EXPLODE[link] ?? [0, 0, 0];
  return (
    <group position={[e[0] * f - origin[0], e[1] * f - origin[1], e[2] * f - origin[2]]}>
      {meshes.filter((m) => m.link === link && !opts.hidden?.includes(m.component)).map((m) => {
        const internal = m.component === 'internals';
        if (internal && !opts.xray && !f) return null;
        const selected = opts.selected === m.component;
        const ghost = opts.xray && !internal;
        return (
          <mesh key={m.name} geometry={m.geometry} userData={{ component: m.component }} castShadow onClick={onSelect && ((ev) => { ev.stopPropagation(); onSelect(m.component); })}>
            <meshStandardMaterial color={internal ? '#4f7261' : m.color} roughness={0.55} metalness={0.15} wireframe={opts.wireframe}
              transparent={ghost} opacity={ghost ? 0.22 : 1} depthWrite={!ghost} emissive={selected ? '#c9793a' : '#000000'} emissiveIntensity={selected ? 0.55 : 0} />
          </mesh>
        );
      })}
    </group>
  );
}

const EYES: Record<string, [number, number, number]> = { // width, height, tilt
  neutral: [14, 9, 0], happy: [15, 5, 0.18], curious: [13, 12, -0.12], focused: [15, 5.5, -0.2], sleepy: [14, 2.5, 0], surprised: [12, 14, 0],
};
function Eyes({ visible }: { visible: boolean }) {
  const refs = [useRef<THREE.Mesh>(null), useRef<THREE.Mesh>(null)];
  useFrame(({ clock }) => {
    const s = useSim.getState().state;
    if (!s) return;
    const t = clock.elapsedTime;
    const mode = s.audio.assistant_state;
    let [w, h, tilt] = EYES[s.simulation.estop ? 'surprised' : s.robot.expression] ?? EYES.neutral;
    if (mode === 'listening') h *= 1.25;
    if (mode === 'speaking') h *= 0.8 + 0.3 * Math.abs(Math.sin(t * 9));
    if (t % 4.2 < 0.12) h = 0.8;
    const look = mode === 'thinking' ? Math.sin(t * 3) * 4 : 0;
    refs.forEach((r, i) => {
      if (!r.current) return;
      const side = i ? 1 : -1;
      r.current.position.set(side * 16.5 + look, -41, 224 + (mode === 'thinking' ? 4 : 0));
      r.current.scale.lerp(new THREE.Vector3(w, h, 1), 0.35);
      r.current.rotation.set(Math.PI / 2, tilt * side, 0);
    });
  });
  const shape = useMemo(() => {
    const s = new THREE.Shape();
    s.absellipse(0, 0, 0.5, 0.5, 0, Math.PI * 2, false, 0);
    return new THREE.ShapeGeometry(s, 32);
  }, []);
  return <group visible={visible}>{refs.map((r, i) => <mesh key={i} ref={r} geometry={shape} scale={[14, 9, 1]}><meshBasicMaterial color="#f4c9a4" side={THREE.DoubleSide} toneMapped={false} /></mesh>)}</group>;
}

const Axis = () => <mesh rotation={[0, 0, Math.PI / 2]} renderOrder={10}><cylinderGeometry args={[1, 1, 34, 8]} /><meshBasicMaterial color="#e8a25f" depthTest={false} /></mesh>;

function Arm({ side, meshes, opts, onSelect, gait }: { side: 'left' | 'right'; meshes: Mesh[]; opts: SceneOptions; onSelect?: (c: ComponentId) => void; gait: Gait }) {
  const sx = side === 'left' ? 37 : -37;
  const S: [number, number, number] = [sx, -20, 147];
  const E: [number, number, number] = [sx, -45.377, 135.167];
  const W: [number, number, number] = [sx, -70.491, 141.896];
  const upper = useRef<THREE.Group>(null), fore = useRef<THREE.Group>(null), wrist = useRef<THREE.Group>(null);
  const jawA = useRef<THREE.Group>(null), jawB = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    const joints = useSim.getState().state?.joints;
    if (!joints || !upper.current || !fore.current || !wrist.current || !jawA.current || !jawB.current) return;
    const get = (n: string) => joints.find((j) => j.id === `${side}_${n}`)!.current;
    const k = 1 - Math.exp(-dt * 25);
    const s = useSim.getState().state!;
    // Counter-swing while walking is cosmetic; it is off whenever the hand is working.
    const busy = s.task || s.holding?.side === side || s.gesture;
    const sway = busy ? 0 : Math.sin(gait.phase + (side === 'left' ? Math.PI : 0)) * gait.amount * 9;
    upper.current.rotation.x += (-rad(get('shoulder') + 25 + sway) - upper.current.rotation.x) * k;
    fore.current.rotation.x += (-rad(get('elbow') - 40) - fore.current.rotation.x) * k;
    wrist.current.rotation.x = -(upper.current.rotation.x + fore.current.rotation.x) - gait.lean; // the hand stays level
    const jaw = rad(get('gripper') - 35);
    jawA.current.rotation.z += (-jaw - jawA.current.rotation.z) * k;
    jawB.current.rotation.z += (jaw - jawB.current.rotation.z) * k;
  });
  const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]] as [number, number, number];
  const link = (name: string, origin: [number, number, number]) => <Links meshes={meshes} link={`${side}_${name}`} origin={origin} opts={opts} onSelect={onSelect} />;
  const f = opts.explode ?? 0;
  const out = Math.sign(sx) * f;
  const jawPivot = (j: number): [number, number, number] => [sx + j * 4.2, W[1] - 10.2, W[2]];
  return (
    <group>
      {link('shoulder', [0, 0, 0])}
      <group position={[S[0] + out * 20, S[1], S[2]]}>
        <group ref={upper}>
          {opts.joints && <Axis />}
          {link('upper_arm', [S[0] + out * 20, S[1], S[2]])}
          <group position={sub(E, S)}>
            <group ref={fore}>
              {opts.joints && <Axis />}
              <group position={[out * 28, -f * 30, 0]}>{link('forearm', E)}</group>
              <group position={sub(W, E)}>
                <group ref={wrist} position={[out * 40, -f * 55, 0]}>
                  {link('gripper', W)}
                  {([[-1, jawA, 'jaw_a'], [1, jawB, 'jaw_b']] as const).map(([j, ref, name]) => (
                    <group key={name} position={sub(jawPivot(j), W)}>
                      <group ref={ref}>
                        {opts.joints && <mesh renderOrder={10}><sphereGeometry args={[1.6]} /><meshBasicMaterial color="#e8a25f" depthTest={false} /></mesh>}
                        <group position={[j * f * 12, -f * 18, 0]}>{link(name, jawPivot(j))}</group>
                      </group>
                    </group>
                  ))}
                </group>
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

/** Activity light on the head: amber = microphone, white = camera, red = physical privacy switch on. */
function Indicator() {
  const p = useSim((s) => s.state?.privacy);
  const color = !p ? '#333333' : p.switch ? '#d9362b' : p.mic_indicator ? '#ffb020' : p.camera_indicator ? '#f5f3ee' : '#333333';
  return <mesh position={[-38, -40.5, 253]}><sphereGeometry args={[2.6, 16, 12]} /><meshBasicMaterial color={color} toneMapped={false} /></mesh>;
}

interface Gait { phase: number; amount: number; lean: number; crouch: number }
const SEG = 50;
const boxGeo = new RoundedBoxGeometry(17, 21, 1, 3, 0.4);

/** Two-segment legs with knees and stepping feet. A simulator extension: the physical R1 legs are rigid. */
function WalkingLegs({ meshes, opts, onSelect, gait }: { meshes: Mesh[]; opts: SceneOptions; onSelect?: (c: ComponentId) => void; gait: Gait }) {
  const parts = useRef<Record<string, THREE.Object3D | null>>({});
  const set = (k: string) => (o: THREE.Object3D | null) => { parts.current[k] = o; };
  useFrame(() => {
    for (const side of ['left', 'right'] as const) {
      const phase = gait.phase + (side === 'left' ? 0 : Math.PI);
      const forward = Math.sin(phase) * 13 * gait.amount;
      const lift = Math.max(0, Math.cos(phase)) * 11 * gait.amount;
      const hip = new THREE.Vector2(0, 117 - gait.crouch);
      const ankle = new THREE.Vector2(-forward, 17 + lift);
      const d = ankle.clone().sub(hip);
      const r = Math.min(d.length(), SEG * 2);
      const knee = hip.clone().add(ankle).multiplyScalar(0.5);
      const normal = new THREE.Vector2(-d.y, d.x).normalize();
      if (normal.x < 0) normal.negate(); // knees fold backward, away from the work in front
      knee.addScaledVector(normal, Math.sqrt(Math.max(0, SEG * SEG - (r / 2) ** 2)));
      const place = (name: string, low: THREE.Vector2, high: THREE.Vector2) => {
        const m = parts.current[`${side}_${name}`];
        if (!m) return;
        const u = high.clone().sub(low);
        m.position.set(side === 'left' ? 31 : -31, (low.x + high.x) / 2, (low.y + high.y) / 2);
        m.rotation.x = Math.atan2(-u.x, u.y);
        m.scale.z = u.length();
      };
      place('thigh', knee, hip);
      place('shin', ankle, knee);
      parts.current[`${side}_knee`]?.position.set(side === 'left' ? 31 : -31, knee.x, knee.y);
      parts.current[`${side}_hip`]?.position.set(side === 'left' ? 31 : -31, hip.x, hip.y);
      parts.current[`${side}_foot`]?.position.set(0, ankle.x, lift);
    }
  });
  const mat = (selected: boolean, color = '#1d2026') => <meshStandardMaterial color={color} roughness={0.42} metalness={0.35} wireframe={opts.wireframe} emissive={selected ? '#c9793a' : '#000000'} emissiveIntensity={selected ? 0.55 : 0} />;
  return (
    <>
      {(['left', 'right'] as const).map((side) => {
        const legHidden = opts.hidden?.includes(`${side}_leg`);
        const pick = onSelect && ((e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect(`${side}_leg`); });
        return (
          <group key={side}>
            <group visible={!legHidden}>
              {['thigh', 'shin'].map((n) => <mesh key={n} ref={set(`${side}_${n}`)} geometry={boxGeo} castShadow onClick={pick} userData={{ component: `${side}_leg` }}>{mat(opts.selected === `${side}_leg`)}</mesh>)}
              {['knee', 'hip'].map((n) => <group key={n} ref={set(`${side}_${n}`)}><mesh rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[10.5, 10.5, 21, 24]} />{mat(false, '#33383d')}</mesh><mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[5.5, 5.5, 22.4, 20]} />{mat(false, '#c9793a')}</mesh></group>)}
            </group>
            <group ref={set(`${side}_foot`)}><Links meshes={meshes} link={`${side}_foot`} origin={[0, 0, 0]} opts={opts} onSelect={onSelect} /></group>
          </group>
        );
      })}
    </>
  );
}

function Robot({ meshes, opts, onSelect, onTransform }: { meshes: Mesh[]; opts: SceneOptions; onSelect?: (c: ComponentId) => void; onTransform?: (t: Transform) => void }) {
  const root = useRef<THREE.Group>(null), head = useRef<THREE.Group>(null), upper = useRef<THREE.Group>(null);
  const gait = useRef<Gait>({ phase: 0, amount: 0, lean: 0, crouch: 0 }).current;
  const extended = useSim((s) => s.state?.simulation.config.extended_mobility !== false);
  const last = useRef(0);
  useFrame(({ clock, scene }, dt) => {
    const s = useSim.getState().state;
    if (!s || !root.current || !head.current) return;
    const k = 1 - Math.exp(-dt * 20);
    const r = root.current;
    r.position.lerp(new THREE.Vector3(s.robot.position.x, s.robot.position.y, s.robot.position.z), k);
    const diff = Math.atan2(Math.sin(rad(s.robot.orientation) - r.rotation.y), Math.cos(rad(s.robot.orientation) - r.rotation.y));
    r.rotation.y += diff * k;
    head.current.rotation.z += (rad(s.robot.head_yaw) - head.current.rotation.z) * k;
    head.current.position.z += (165 + (s.robot.docked ? 0 : 55) - head.current.position.z) * k;
    head.current.rotation.x += ((s.task ? 0.16 : 0) - head.current.rotation.x) * k * 0.4; // looks down at its work
    const speed = Math.abs(s.robot.velocity) + Math.abs(rad(s.robot.angular_velocity)) * 0.035;
    const moving = extended && speed > 0.004 && !s.simulation.paused && !s.simulation.estop;
    gait.amount += ((moving ? Math.min(1, speed / 0.07) : 0) - gait.amount) * Math.min(1, dt * 9);
    if (moving) gait.phase += dt * (5 + Math.min(speed, 0.25) * 55) * (s.robot.velocity < -0.004 ? -1 : 1);
    gait.crouch += (s.posture.crouch - gait.crouch) * k;
    gait.lean += (rad(s.posture.lean) - gait.lean) * k;
    if (upper.current) {
      const breathe = Math.sin(clock.elapsedTime * 1.8) * 0.5 * (1 - gait.amount);
      const bob = Math.abs(Math.cos(gait.phase)) * 2.2 * gait.amount;
      upper.current.position.z = 117 - gait.crouch + (s.posture.crouch > 1 ? 0 : breathe - bob);
      upper.current.rotation.x = gait.lean;
      upper.current.rotation.y = Math.sin(gait.phase) * 0.035 * gait.amount;
    }
    if (onTransform && opts.selected && clock.elapsedTime - last.current > 0.25) {
      last.current = clock.elapsedTime;
      const box = new THREE.Box3();
      let quat: THREE.Quaternion | null = null;
      scene.traverse((o) => {
        if (o.userData.component !== opts.selected) return;
        box.expandByObject(o);
        quat ??= o.getWorldQuaternion(new THREE.Quaternion());
      });
      if (!box.isEmpty() && quat) {
        const c = box.getCenter(new THREE.Vector3());
        const e = new THREE.Euler().setFromQuaternion(quat, 'YXZ');
        const mm = (v: number) => Math.round(v * 10000) / 10;
        onTransform({ position: [mm(c.x), mm(c.y), mm(c.z)], rotationDeg: [e.x, e.y, e.z].map((v) => Math.round(THREE.MathUtils.radToDeg(v))) as [number, number, number] });
      }
    }
  });
  const stat = (l: string) => <Links meshes={meshes} link={l} origin={[0, 0, 0]} opts={opts} onSelect={onSelect} />;
  return (
    <group ref={root}>
      <group rotation={[-Math.PI / 2, 0, 0]} scale={0.001}>
        {extended ? <WalkingLegs meshes={meshes} opts={opts} onSelect={onSelect} gait={gait} /> : <>{stat('left_leg')}{stat('right_leg')}{stat('left_foot')}{stat('right_foot')}</>}
        <group ref={upper} position={[0, 0, 117]}>
          <group position={[0, 0, -117]}>
            {stat('torso')}{stat('torso_internal')}
            <group ref={head} position={[0, 0, 165]}>
              <Links meshes={meshes} link="head" origin={[0, 0, 165]} opts={opts} onSelect={onSelect} />
              <Links meshes={meshes} link="head_internal" origin={[0, 0, 165]} opts={opts} onSelect={onSelect} />
              <group position={[0, 0, -165 + 70 * (opts.explode ?? 0)]}><Eyes visible={!opts.hidden?.includes('head_screen')} />{!opts.hidden?.includes('head') && <Indicator />}</group>
            </group>
            <Arm side="left" meshes={meshes} opts={opts} onSelect={onSelect} gait={gait} />
            <Arm side="right" meshes={meshes} opts={opts} onSelect={onSelect} gait={gait} />
          </group>
        </group>
      </group>
    </group>
  );
}

function ObjectShape({ o, outline }: { o: DeskObject; outline?: boolean }) {
  const mat = (color = o.color, roughness = 0.6, metalness = 0.05) => <meshStandardMaterial color={color} roughness={roughness} metalness={metalness} />;
  const rounded = useMemo(() => new RoundedBoxGeometry(o.w, o.h, o.d, 3, Math.min(o.w, o.h, o.d) * 0.18), [o.w, o.h, o.d]);
  const along = o.w >= o.d;
  const len = Math.max(o.w, o.d), thick = Math.min(o.w, o.d);
  const rod = (from: number, size: number, color: string, radius = thick / 2, metal = 0.1) => (
    <mesh position={along ? [from, o.h / 2, 0] : [0, o.h / 2, from]} rotation={along ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[radius, radius, size, 24]} />{mat(color, 0.35, metal)}</mesh>
  );
  const line = (x: number, z: number, w: number, d: number, color: string, y = o.h + 0.0006) => <mesh key={`${x}${z}`} position={[x, y, z]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[w, d]} /><meshBasicMaterial color={color} /></mesh>;
  return (
    <group>
      {o.kind === 'pen' ? (<>{rod(0, len * 0.78, o.color)}{rod(len * 0.43, len * 0.1, '#c9c9c9', thick * 0.3, 0.8)}{rod(-len * 0.43, len * 0.12, '#c9793a', thick * 0.52)}</>)
      : o.kind === 'battery' ? (<>{rod(-len * 0.14, len * 0.66, o.color)}{rod(len * 0.31, len * 0.26, '#b8893a', thick / 2, 0.7)}{rod(len * 0.47, len * 0.07, '#d8d8d8', thick * 0.18, 0.9)}</>)
      : o.kind === 'ball' ? <mesh position={[0, o.w / 2, 0]} castShadow><sphereGeometry args={[o.w / 2, 40, 28]} />{mat(o.color, 0.95)}</mesh>
      : o.shape === 'circle' ? (<>
          <mesh position={[0, o.h / 2, 0]} castShadow receiveShadow><cylinderGeometry args={[o.w / 2, o.w / 2.15, o.h, 48, 1, true]} /><meshPhysicalMaterial color={o.color} side={THREE.DoubleSide} roughness={0.22} clearcoat={0.8} /></mesh>
          <mesh position={[0, 0.004, 0]}><cylinderGeometry args={[o.w / 2.2, o.w / 2.2, 0.008, 48]} />{mat(o.color, 0.3)}</mesh>
          <mesh position={[0, o.h, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[o.w / 2 - 0.0015, 0.002, 12, 48]} />{mat(o.color, 0.25)}</mesh>
          <mesh position={[0, o.h * 0.82, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[o.w / 2 - 0.004, 48]} />{mat('#2c1a10', 0.15)}</mesh>
          <mesh position={[o.w / 2, o.h / 2, 0]} castShadow><torusGeometry args={[o.h / 4, 0.006, 14, 32]} />{mat(o.color, 0.25)}</mesh>
        </>)
      : o.kind === 'laptop' ? <mesh geometry={rounded} position={[0, o.h / 2, 0]} castShadow receiveShadow>{mat(o.color, 0.35, 0.7)}</mesh>
      : <mesh geometry={rounded} position={[0, o.h / 2, 0]} castShadow receiveShadow>{mat(o.color, o.kind === 'cube' ? 0.7 : 0.6)}</mesh>}
      {o.kind === 'eraser' && <mesh position={[0, o.h / 2, 0]}><boxGeometry args={along ? [o.w * 0.45, o.h * 1.04, o.d * 1.04] : [o.w * 1.04, o.h * 1.04, o.d * 0.45]} />{mat('#46636f', 0.8)}</mesh>}
      {o.kind === 'cube' && [[0, 0], [-0.26, -0.26], [0.26, 0.26]].map(([a, b]) => <mesh key={a} position={[a * o.w, o.h + 0.0004, b * o.d]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[o.w * 0.09, 16]} /><meshBasicMaterial color="#4a3420" /></mesh>)}
      {o.kind === 'laptop' && (<>
        {line(0, -0.015, o.w * 0.86, o.d * 0.52, '#2a2d31')}
        {Array.from({ length: 52 }, (_, i) => <mesh key={i} position={[-0.12 + (i % 13) * 0.02, o.h + 0.0016, -0.065 + Math.floor(i / 13) * 0.024]}><boxGeometry args={[0.016, 0.002, 0.018]} />{mat('#16181b', 0.5)}</mesh>)}
        {line(0, 0.068, 0.095, 0.052, '#7d8287')}
        <group position={[0, o.h, -o.d / 2]} rotation={[-0.22, 0, 0]}>
          <mesh position={[0, 0.095, 0]} castShadow><boxGeometry args={[o.w, 0.19, 0.007]} />{mat(o.color, 0.35, 0.7)}</mesh>
          <mesh position={[0, 0.095, 0.0038]}><planeGeometry args={[o.w - 0.016, 0.174]} /><meshBasicMaterial color="#171c21" toneMapped={false} /></mesh>
          {Array.from({ length: 11 }, (_, i) => <mesh key={i} position={[-0.075 + ((i * 7) % 3) * 0.012 - ((i * 5) % 4) * 0.004, 0.166 - i * 0.0135, 0.0042]}><planeGeometry args={[0.05 + ((i * 13) % 5) * 0.012, 0.0035]} /><meshBasicMaterial color={['#c9a574', '#8fb09a', '#b9bdc2'][i % 3]} toneMapped={false} /></mesh>)}
        </group>
      </>)}
      {o.kind === 'notebook' && (<>{[0, 1, 2, 3, 4, 5, 6].map((i) => line(0.006, -0.07 + i * 0.023, o.w * (0.74 - (i % 3) * 0.12), 0.0022, '#51606b'))}{Array.from({ length: 12 }, (_, i) => <mesh key={`r${i}`} position={[-o.w / 2 + 0.006, o.h + 0.002, -0.088 + i * 0.016]} rotation={[0, 0, Math.PI / 2]}><torusGeometry args={[0.004, 0.0009, 8, 16]} />{mat('#9ba0a4', 0.3, 0.9)}</mesh>)}</>)}
      {o.kind === 'book' && (<><mesh position={[0.004, o.h / 2, 0]}><boxGeometry args={[o.w, o.h * 0.72, o.d * 1.004]} />{mat('#ece6d8', 0.9)}</mesh>{[-0.05, 0, 0.05].map((z) => line(0, z, 0.07, 0.028, '#e8e2d4'))}</>)}
      {outline && <Line color="#e8a25f" lineWidth={2} points={circle(Math.max(o.w, o.d) / 2 + 0.008)} position={[0, 0.002, 0]} />}
    </group>
  );
}
const circle = (r: number) => Array.from({ length: 41 }, (_, i) => [Math.cos((i / 40) * Math.PI * 2) * r, 0, Math.sin((i / 40) * Math.PI * 2) * r] as [number, number, number]);

const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
type Drag = { id: string; x: number; z: number; moved: boolean } | null;

function Movable({ o, children, drag, ...events }: { o: DeskObject; children: ReactNode; drag: Drag } & Record<string, unknown>) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    const live = useSim.getState().state?.objects.find((x) => x.id === o.id);
    if (!live || !ref.current) return;
    const d = drag?.id === o.id && drag.moved ? drag : null;
    const target = new THREE.Vector3(d?.x ?? live.x, live.y + (d ? 0.02 : 0), d?.z ?? live.z);
    ref.current.position.lerp(target, 1 - Math.exp(-dt * 22));
    ref.current.rotation.y = live.rot;
  });
  return <group ref={ref} position={[o.x, o.y, o.z]} {...events}>{children}</group>;
}

function Objects({ objects, opts, onMove, onPick, picked, setDragging }: { objects: DeskObject[]; opts: SceneOptions; onMove?: (id: string, x: number, z: number) => void; onPick?: (id: string) => void; picked?: string | null; setDragging: (v: boolean) => void }) {
  const [drag, setDrag] = useState<Drag>(null);
  const hit = (e: ThreeEvent<PointerEvent>) => e.ray.intersectPlane(plane, new THREE.Vector3());
  return (
    <>
      {objects.map((o) => {
        const d = drag?.id === o.id ? drag : null;
        return (
          <Movable key={o.id} o={o} drag={drag}
            onPointerDown={(e: ThreeEvent<PointerEvent>) => { if (!onMove && !onPick) return; e.stopPropagation(); onPick?.(o.id); if (onMove) { (e.target as Element).setPointerCapture(e.pointerId); setDrag({ id: o.id, x: o.x, z: o.z, moved: false }); setDragging(true); } }}
            onPointerMove={(e: ThreeEvent<PointerEvent>) => { if (!d) return; const p = hit(e); if (p && (d.moved || Math.hypot(p.x - o.x, p.z - o.z) > 0.04)) setDrag({ id: o.id, x: p.x, z: p.z, moved: true }); }}
            onPointerUp={() => { if (!d) return; if (d.moved) onMove?.(o.id, Number(d.x.toFixed(3)), Number(d.z.toFixed(3))); setDrag(null); setDragging(false); }}>
            <ObjectShape o={o} outline={opts.collisions || picked === o.id} />
          </Movable>
        );
      })}
    </>
  );
}

function woodTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 683;
  const g = c.getContext('2d')!;
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#9a7552';
  g.fillRect(0, 0, c.width, c.height);
  for (let plank = 0; plank < 6; plank++) {
    const y = (plank * c.height) / 6;
    g.fillStyle = `rgba(${rand() > 0.5 ? '255,230,200' : '60,35,15'},${0.04 + rand() * 0.08})`;
    g.fillRect(0, y, c.width, c.height / 6);
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(58,36,18,${0.05 + rand() * 0.14})`;
      g.lineWidth = 0.5 + rand() * 1.8;
      const gy = y + rand() * (c.height / 6), amp = rand() * 5, phase = rand() * 6;
      g.beginPath();
      for (let x = 0; x <= c.width; x += 32) g.lineTo(x, gy + Math.sin(x / 140 + phase) * amp);
      g.stroke();
    }
    g.fillStyle = 'rgba(40,24,12,.55)';
    g.fillRect(0, y, c.width, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Image-based lighting so metals and glazes reflect a room, generated locally. */
function Reflections() {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl);
    const env = pm.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.42;
    return () => { scene.environment = null; env.dispose(); pm.dispose(); };
  }, [gl, scene]);
  return null;
}

function Desk({ width, depth }: { width: number; depth: number }) {
  const wood = useMemo(woodTexture, []);
  const top = useMemo(() => new RoundedBoxGeometry(width + 0.015, 0.032, depth + 0.015, 3, 0.007), [width, depth]);
  return (
    <group>
      <mesh geometry={top} position={[0, -0.0162, 0]} receiveShadow castShadow><meshStandardMaterial color="#6e5038" roughness={0.6} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0001, 0]} receiveShadow><planeGeometry args={[width, depth]} /><meshStandardMaterial map={wood} roughness={0.48} /></mesh>
      {[-1, 1].flatMap((x) => [-1, 1].map((z) => <mesh key={`${x}${z}`} position={[x * (width / 2 - 0.05), -0.34, z * (depth / 2 - 0.05)]} castShadow><boxGeometry args={[0.04, 0.62, 0.04]} /><meshStandardMaterial color="#1c1c1b" metalness={0.7} roughness={0.35} /></mesh>))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.65, 0]} receiveShadow><circleGeometry args={[2.6, 64]} /><meshStandardMaterial color="#24221f" roughness={0.95} /></mesh>
    </group>
  );
}

function TaskPath() {
  const key = useSim((s) => (s.state?.task?.path.length ? JSON.stringify([[s.state.robot.position.x, s.state.robot.position.z], ...s.state.task.path]) : ''));
  if (!key) return null;
  const points = (JSON.parse(key) as [number, number][]).map(([x, z]) => [x, 0.004, z] as [number, number, number]);
  return <><Line points={points} color="#e8905a" lineWidth={2} dashed dashSize={0.015} gapSize={0.01} /><mesh position={points[points.length - 1]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.018, 0.024, 32]} /><meshBasicMaterial color="#e8905a" /></mesh></>;
}

function Collision({ state }: { state: Snapshot }) {
  const { position: p, orientation } = state.robot;
  const prox = useSim((s) => s.sensors.find((c) => c.id === 'proximity.front')?.value);
  const w = state.desk.width / 2, d = state.desk.depth / 2;
  return (
    <>
      <Line color="#e0736a" points={[[-w, 0.004, -d], [w, 0.004, -d], [w, 0.004, d], [-w, 0.004, d], [-w, 0.004, -d]]} />
      <group position={[p.x, 0.005, p.z]} rotation={[0, rad(orientation), 0]}>
        <Line color="#e8a25f" points={circle(state.desk.robot_radius)} />
        {prox != null && <Line color="#7fae93" lineWidth={2} points={[[0, 0.12, state.desk.robot_radius], [0, 0.12, state.desk.robot_radius + prox / 100]]} />}
      </group>
    </>
  );
}

const VIEWS: Record<View, [number, number, number]> = { iso: [0.45, 0.42, 0.62], front: [0, 0.18, 0.72], side: [0.72, 0.18, 0], top: [0, 0.95, 0.001] };
const UP = new THREE.Vector3(0, 1, 0);
function Rig({ opts, dragging }: { opts: SceneOptions; dragging: boolean }) {
  const controls = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const prev = useRef(new THREE.Vector3());
  const yawRef = useRef(0);
  const first = opts.camera === 'first';
  useEffect(() => {
    const s = useSim.getState().state;
    const base = new THREE.Vector3(s?.robot.position.x ?? 0, 0.13, s?.robot.position.z ?? 0.16);
    yawRef.current = opts.facing ? rad(s?.robot.orientation ?? 0) : 0;
    camera.position.copy(base).add(new THREE.Vector3(...VIEWS[opts.view ?? 'iso']).applyAxisAngle(UP, yawRef.current));
    prev.current.copy(base);
    controls.current?.target.copy(base);
    (camera as THREE.PerspectiveCamera).fov = first ? 52 : 40;
    camera.updateProjectionMatrix();
    controls.current?.update();
  }, [opts.view, opts.viewNonce, opts.facing, first, camera]);
  useFrame(() => {
    const s = useSim.getState().state;
    if (!s) return;
    const p = s.robot.position;
    if (first) {
      const h = rad(s.robot.orientation + s.robot.head_yaw);
      camera.position.set(p.x + Math.sin(h) * 0.05, p.y + 0.252, p.z + Math.cos(h) * 0.05);
      camera.lookAt(p.x + Math.sin(h), p.y + 0.02, p.z + Math.cos(h));
      const cam = camera as THREE.PerspectiveCamera;
      const vertical = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(rad(s.camera.fov) / 2) / cam.aspect));
      if (Math.abs(cam.fov - vertical) > 0.1) { cam.fov = vertical; cam.updateProjectionMatrix(); }
    } else if (controls.current) {
      const next = new THREE.Vector3(p.x, 0.13, p.z);
      camera.position.add(next.clone().sub(prev.current));
      if (opts.facing) { // portrait views keep showing the robot's face when it turns
        const yaw = rad(s.robot.orientation);
        camera.position.sub(next).applyAxisAngle(UP, yaw - yawRef.current).add(next);
        yawRef.current = yaw;
      }
      controls.current.target.copy(next);
      prev.current.copy(next);
      controls.current.update();
    }
  });
  return first ? null : <OrbitControls ref={controls} enabled={!dragging} enablePan={false} minDistance={0.28} maxDistance={2.2} maxPolarAngle={Math.PI / 2.05} />;
}

export interface SceneProps {
  options?: SceneOptions; showDesk?: boolean; onSelect?: (c: ComponentId) => void; onTransform?: (t: Transform) => void;
  onMoveObject?: (id: string, x: number, z: number) => void; onPickObject?: (id: string) => void; pickedObject?: string | null;
  background?: string; label?: string;
}

function SceneImpl({ options = {}, showDesk = true, onSelect, onTransform, onMoveObject, onPickObject, pickedObject, background = '#191917', label = '3D view of the virtual robot' }: SceneProps) {
  const meshes = useQuery({ queryKey: ['robot-mesh'], queryFn: loadMeshes, staleTime: Infinity });
  // Only structural snapshot parts trigger React renders; poses are read inside the frame loop.
  const objectsKey = useSim((s) => (s.state ? JSON.stringify(s.state.objects.map((o) => ({ ...o, x: 0, z: 0, y: 0, rot: 0 }))) : ''));
  const state = useSim((s) => (options.collisions ? s.state : null));
  const ready = useSim((s) => s.state !== null);
  const objects: DeskObject[] = useMemo(() => {
    const live = useSim.getState().state?.objects ?? [];
    return objectsKey ? (JSON.parse(objectsKey) as DeskObject[]).map((o) => ({ ...o, ...live.find((l) => l.id === o.id) })) : [];
  }, [objectsKey]);
  const [dragging, setDragging] = useState(false);
  if (meshes.error) return <ErrorState error={meshes.error} retry={() => void meshes.refetch()} />;
  if (!meshes.data || !ready) return <div className="grid h-full place-items-center"><Loading label={meshes.data ? 'Waiting for simulator state' : 'Loading CAD model'} /></div>;
  return (
    <div className="h-full w-full" role="img" aria-label={label}>
      <Canvas shadows="soft" dpr={[1, 1.75]} camera={{ fov: 40, near: 0.01, far: 20, position: [0.45, 0.55, 0.8] }}>
        {background !== 'transparent' && <color attach="background" args={[background]} />}
        <Reflections />
        <hemisphereLight args={['#fff4e6', '#4a4038', 0.75]} />
        <directionalLight position={[0.7, 1.5, 0.8]} color="#fff0dc" intensity={2.1} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0002} shadow-normalBias={0.004} shadow-radius={4} shadow-camera-left={-0.75} shadow-camera-right={0.75} shadow-camera-top={0.75} shadow-camera-bottom={-0.75} />
        <directionalLight position={[-1, 0.7, -0.7]} color="#c8d8ec" intensity={0.8} />
        {showDesk ? (
          <>
            <Desk width={1.2} depth={0.8} />
            <TaskPath />
            <Objects objects={objects} opts={options} onMove={onMoveObject} onPick={onPickObject} picked={pickedObject} setDragging={setDragging} />
          </>
        ) : <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.001, 0.16]} receiveShadow><circleGeometry args={[0.2, 48]} /><shadowMaterial opacity={0.18} /></mesh>}
        {state && <Collision state={state} />}
        <Robot meshes={meshes.data} opts={options} onSelect={onSelect} onTransform={onTransform} />
        <Rig opts={options} dragging={dragging} />
      </Canvas>
    </div>
  );
}
export const RobotScene = memo(SceneImpl);
