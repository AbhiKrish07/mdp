import { useState } from 'react';
import { api, useResource } from '@desk/simulation-client';
import { act, Button, Card, Query, Select, Slider, Status, Toggle } from '@desk/ui';
import { COMPONENTS, type ComponentId, type SceneOptions, type Transform } from '@desk/ui/scene';
import { configure, post, Viewport, WithState } from '../shared';

const label = (c: string) => c.replace(/_/g, ' ');
const HIERARCHY: [string, string[]][] = [['torso (root)', []], ['  head → head screen (virtual yaw)', []], ['  left leg → left foot (fixed)', []], ['  right leg → right foot (fixed)', []], ['  left shoulder', ['left_shoulder']], ['    left elbow', ['left_elbow']], ['      left gripper', ['left_gripper']], ['  right shoulder', ['right_shoulder']], ['    right elbow', ['right_elbow']], ['      right gripper', ['right_gripper']]];

function ObjectEditor({ objects }: { objects: { id: string; name: string; x: number; z: number; w: number; d: number; movable: boolean }[] }) {
  const [id, setId] = useState('mug');
  const o = objects.find((x) => x.id === id) ?? objects[0];
  const move = (patch: object) => post(`/objects/${o.id}`, { x: o.x, z: o.z, ...patch });
  return (
    <div className="space-y-3">
      <Select label="Object" value={o.id} options={objects.map((x) => [x.id, `${x.name}${x.movable ? ' (pushable)' : ''}`] as [string, string])} onChange={setId} />
      <Slider label="x" value={o.x} min={-0.6 + o.w / 2} max={0.6 - o.w / 2} step={0.01} unit="m" onCommit={(x) => move({ x })} />
      <Slider label="z" value={o.z} min={-0.4 + o.d / 2} max={0.4 - o.d / 2} step={0.01} unit="m" onCommit={(z) => move({ z })} />
      <Button onClick={() => move({ drop_height: 0.2 })}>Drop object from 20 cm</Button>
      <div className="label">You can also drag objects directly in the viewport.</div>
    </div>
  );
}

function Replay() {
  const q = useResource<{ id: number; duration: number; commands: number }[]>('recordings', '/simulation/recordings');
  return (
    <WithState>{(s) => (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {s.simulation.recording ? <Button variant="primary" onClick={() => post('/simulation/record/stop')}>Stop recording</Button> : <Button disabled={s.simulation.replaying} onClick={() => post('/simulation/record/start')}>Record session</Button>}
          {s.simulation.replaying && <Button onClick={() => post('/simulation/replay-stop')}>Stop replay</Button>}
        </div>
        <Query q={q} empty={<div className="label">No recordings yet. Recordings are kept until the API restarts.</div>}>
          {(list) => <>{list.map((r) => <div key={r.id} className="flex items-center justify-between"><span className="text-xs">#{r.id} · {r.duration}s · {r.commands} commands</span><Button disabled={s.simulation.recording} onClick={() => post(`/simulation/replay/${r.id}`)}>Replay</Button></div>)}</>}
        </Query>
      </div>
    )}</WithState>
  );
}

export default function Physics() {
  const [opts, setOpts] = useState<SceneOptions>({ collisions: true, joints: true, explode: 0, hidden: [], selected: null });
  const [transform, setTransform] = useState<Transform | null>(null);
  const patch = (p: SceneOptions) => setOpts((o) => ({ ...o, ...p }));
  const select = (c: ComponentId) => { setTransform(null); patch({ selected: c }); };
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <div className="min-w-0 space-y-4">
        <Viewport className="h-[56vh] min-h-96" options={opts} onSelect={select} onTransform={setTransform}
          onMoveObject={(id, x, z) => void act(api(`/objects/${id}`, 'POST', { x, z }))} />
        <WithState>{(s) => {
          const c = s.simulation.config as Record<string, number | boolean | string>;
          return (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="Simulation" actions={<Status tone={s.simulation.paused ? 'warn' : 'ok'}>{s.simulation.paused ? 'paused' : 'running'}</Status>}>
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => post('/simulation/pause', { paused: !s.simulation.paused })}>{s.simulation.paused ? 'Resume' : 'Pause'}</Button>
                    <Button disabled={!s.simulation.paused} onClick={() => post('/simulation/step', { steps: 1 })}>Step 1</Button>
                    <Button disabled={!s.simulation.paused} onClick={() => post('/simulation/step', { steps: 60 })}>Step 60</Button>
                  </div>
                  <Select label="Scenario preset (resets the simulation)" value={s.simulation.scenario} options={s.simulation.scenarios} onChange={(scenario) => post('/simulation/reset', { scenario })} />
                  <Button onClick={() => post('/simulation/reset', { scenario: s.simulation.scenario }, 'Simulation reset')}>Reset simulation</Button>
                  <Slider label="Simulation speed" value={c.speed as number} min={0.1} max={4} step={0.1} unit="×" onCommit={(speed) => configure({ speed })} />
                  <Select label="Sensor noise mode (applies on reset)" value={c.noise_mode as string} options={[['deterministic', 'Deterministic (seeded)'], ['random', 'Randomised']]} onChange={(noise_mode) => configure({ noise_mode })} />
                  <Slider label="Seed" value={c.seed as number} min={0} max={9999} onCommit={(seed) => configure({ seed })} />
                  <div className="label">Fixed timestep {(s.simulation.timestep * 1000).toFixed(2)} ms · step {s.simulation.step}</div>
                </div>
              </Card>
              <Card title="Physics and movement constraints">
                <div className="space-y-3">
                  <Slider label="Gravity" value={c.gravity as number} min={0.5} max={25} step={0.1} unit="m/s²" onCommit={(gravity) => configure({ gravity })} />
                  <Slider label="Turn speed" value={c.turn_speed as number} min={20} max={240} step={5} unit="°/s" onCommit={(turn_speed) => configure({ turn_speed })} />
                  <Toggle label="Extended mobility (walking legs, crouch, grasp)" hint="Simulator only; off shows the rigid R1 legs" checked={c.extended_mobility as boolean} onChange={(extended_mobility) => configure({ extended_mobility })} />
                  <Toggle label="Allow pushing small objects" hint="Off: the robot stops before them. They never leave the desk." checked={c.push_objects as boolean} onChange={(push_objects) => configure({ push_objects })} />
                  <Toggle label="Object collisions" hint="Desk boundary is always enforced" checked={c.collisions as boolean} onChange={(collisions) => configure({ collisions })} />
                  <Button onClick={() => post('/control/drop', { height: 0.15 })}>Drop robot from 15 cm</Button>
                  <table className="w-full text-xs"><tbody>{s.joints.map((j) => <tr key={j.id}><td>{j.name}</td><td className="text-right font-mono">{j.min}° … {j.max}°</td><td className="text-right font-mono">{j.current.toFixed(1)}°</td></tr>)}</tbody></table>
                  {(['left', 'right'] as const).map((side) => <div key={side} className="label">{side} hand → {s.grippers[side].nearest}: {s.grippers[side].distance_cm} cm{s.grippers[side].contact ? ' (contact)' : ''}</div>)}
                </div>
              </Card>
            </div>
          );
        }}</WithState>
        <Card title="Physics accuracy: kinematic approximation" actions={<Status tone="warn">Not physically validated</Status>}>
          <p className="label m-0">Modelled: fixed-step planar motion with acceleration limits, footprint collision, simple pushing, vertical gravity and trapezoidal joint profiles. Not modelled: mass, friction, tipping, servo torque, structural stress, arm-to-object forces or mechanical safety. Load percentages are heuristic estimates.</p>
        </Card>
      </div>
      <div className="min-w-0 space-y-4">
        <Card title="Components" actions={<Button onClick={() => patch({ hidden: [], selected: null, explode: 0, wireframe: false, xray: false })}>Reset view</Button>}>
          <div className="space-y-2">
            <Slider label="Exploded view" value={opts.explode ?? 0} min={0} max={1.5} step={0.05} unit="×" onCommit={(explode) => patch({ explode })} />
            <Toggle label="Wireframe" checked={!!opts.wireframe} onChange={(wireframe) => patch({ wireframe })} />
            <Toggle label="Engineering internals (X-ray)" checked={!!opts.xray} onChange={(xray) => patch({ xray })} />
            <Toggle label="Joint axes" checked={!!opts.joints} onChange={(joints) => patch({ joints })} />
            <Toggle label="Collision boundaries" checked={!!opts.collisions} onChange={(collisions) => patch({ collisions })} />
          </div>
          <ul className="mt-2 mb-0 max-h-64 list-none overflow-auto p-0">
            {COMPONENTS.map((c) => (
              <li key={c} className="flex items-center gap-2">
                <input type="checkbox" aria-label={`Show ${label(c)}`} checked={!opts.hidden?.includes(c)} onChange={(e) => patch({ hidden: e.target.checked ? opts.hidden?.filter((h) => h !== c) : [...(opts.hidden ?? []), c] })} />
                <button className={`flex-1 rounded border-0 px-2 py-0.5 text-left text-xs capitalize ${opts.selected === c ? 'bg-accent text-accent-ink' : 'bg-transparent text-ink'}`} onClick={() => select(c)}>{label(c)}</button>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Transform inspector">
          {opts.selected ? (transform ? <div className="font-mono text-xs"><div className="mb-1 capitalize">{label(opts.selected)}</div>world centre: {transform.position.join(', ')} mm<br />rotation (x,y,z): {transform.rotationDeg.join(', ')}°</div> : <span className="label">Measuring… (hidden parts have no transform)</span>) : <span className="label">Click a part or a list entry.</span>}
        </Card>
        <Card title="Joint hierarchy"><WithState>{(s) => <pre className="m-0 font-mono text-[11px] leading-5">{HIERARCHY.map(([name, j]) => `${name}${j.length ? `  ${s.joints.find((x) => x.id === j[0])?.current.toFixed(1)}°` : ''}`).join('\n')}</pre>}</WithState></Card>
        <Card title="Desk objects"><WithState>{(s) => <ObjectEditor objects={s.objects} />}</WithState></Card>
        <Card title="Session replay"><Replay /></Card>
      </div>
    </div>
  );
}
