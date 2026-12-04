import { useState } from 'react';
import { ACTIONS, api, CONTEXT_KEYS, DEFAULT_KEYS, useKeyPrefs, useResource, useSim, type Action } from '@desk/simulation-client';
import { act, Button, Card, GrabControls, Modal, Slider, Stat, Status, Toggle } from '@desk/ui';
import { configure, GestureButtons, post, Viewport, WithState } from '../shared';

function KeyBindings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { keys, bind, set } = useKeyPrefs();
  const [waiting, setWaiting] = useState<Action | null>(null);
  return (
    <Modal title="Key mapping" open={open} onClose={() => { setWaiting(null); onClose(); }}>
      <div className="grid max-h-[55vh] grid-cols-[1fr_auto] items-center gap-1.5 overflow-auto">
        {(Object.keys(ACTIONS) as Action[]).map((a) => [
          <span key={a}>{ACTIONS[a]}</span>,
          <Button key={`${a}-k`} className="min-w-28 font-mono" variant={waiting === a ? 'primary' : 'secondary'} onClick={() => setWaiting(a)}
            onKeyDown={(e) => { if (waiting !== a) return; e.preventDefault(); e.stopPropagation(); if (e.code !== 'Tab') { bind(a, e.code); setWaiting(null); } }}
            onKeyUp={(e) => e.preventDefault()}>{waiting === a ? 'Press a key' : keys[a].replace(/^(Key|Digit)/, '')}</Button>,
        ])}
      </div>
      <div className="mt-3 flex gap-2"><Button onClick={() => set({ keys: DEFAULT_KEYS })}>Default layout</Button><Button onClick={() => set({ keys: CONTEXT_KEYS })}>Project-context layout</Button></div>
    </Modal>
  );
}

function PoseLibrary() {
  const poses = useResource<Record<string, Record<string, number>>>('poses');
  const joints = useSim((s) => s.state?.joints);
  const [name, setName] = useState('');
  return (
    <div className="mt-3 border-t border-line pt-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!joints || !name.trim()) return; void act(api('/poses', 'POST', { name: name.trim(), targets: Object.fromEntries(joints.map((j) => [j.id, j.target])) }), 'Pose saved').then(() => setName('')); }}>
        <input className="field" placeholder="Name the current pose" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={!name.trim()}>Save pose</Button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {Object.entries(poses.data ?? {}).map(([n, targets]) => (
          <span key={n} className="inline-flex">
            <Button className="rounded-r-none" onClick={() => post('/pose', { targets, label: n })}>{n}</Button>
            <Button className="rounded-l-none border-l-0" aria-label={`Delete pose ${n}`} onClick={() => act(api(`/poses/${encodeURIComponent(n)}`, 'DELETE'))}>×</Button>
          </span>
        ))}
        {poses.data && !Object.keys(poses.data).length && <span className="label">No custom poses yet.</span>}
      </div>
    </div>
  );
}

export function Control() {
  const prefs = useKeyPrefs();
  const [mapping, setMapping] = useState(false);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Viewport className="h-[52vh] min-h-96" options={{ joints: true }} />
        <WithState>{(s) => (
          <>
            <Card title="Pick up and carry"><GrabControls /></Card>
            <Card title="Gestures and poses"><GestureButtons /><PoseLibrary /></Card>
            <Card title="Joints" actions={<span className="label">validated against travel limits</span>}>
              <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
                {['left', 'right'].map((side) => (
                  <div key={side} className="space-y-4">
                    <h3 className="m-0 text-xs font-semibold capitalize">{side} arm <span className="label font-normal">tip gap {s.grippers[side as 'left' | 'right'].gap_mm} mm</span></h3>
                    {s.joints.filter((j) => j.id.startsWith(side)).map((j) => (
                      <div key={j.id}>
                        <Slider label={j.name} value={j.target} min={j.min} max={j.max} unit="°" disabled={s.simulation.estop} onCommit={(angle) => post(`/joints/${j.id}`, { angle })} />
                        <div className="flex justify-between font-mono text-[11px] text-muted">
                          <span>actual {j.current.toFixed(1)}° · {j.velocity.toFixed(0)}°/s · limits {j.min}…{j.max}</span>
                          <Status tone={j.fault ? 'bad' : j.status === 'idle' ? 'muted' : 'ok'}>{j.fault ?? j.status}</Status>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}</WithState>
      </div>
      <WithState>{(s) => {
        const c = s.simulation.config as Record<string, number>;
        return (
          <div className="flex min-w-0 flex-col gap-4">
            <Card title="Position and orientation" actions={<Button onClick={() => post('/control/reset-position')}>Reset position</Button>}>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="x" value={(s.robot.position.x * 100).toFixed(1)} unit="cm" /><Stat label="z" value={(s.robot.position.z * 100).toFixed(1)} unit="cm" /><Stat label="heading" value={s.robot.orientation.toFixed(0)} unit="°" />
                <Stat label="speed" value={(s.robot.velocity * 100).toFixed(1)} unit="cm/s" /><Stat label="turn" value={s.robot.angular_velocity.toFixed(0)} unit="°/s" /><Stat label="head" value={s.robot.head_yaw.toFixed(0)} unit="°" />
              </div>
              <div className="mt-3"><Slider label="Head yaw (virtual: no physical neck joint)" value={s.robot.head_yaw} min={-60} max={60} unit="°" onCommit={(yaw) => post('/control/head', { yaw })} /></div>
              <div className="mt-2 flex gap-2"><Button onClick={() => post('/control/stop')}>Stop motion</Button></div>
            </Card>
            <Card title="Keyboard control" actions={<Button onClick={() => setMapping(true)}>Key mapping</Button>}>
              <div className="space-y-3">
                <Toggle label="Keyboard control" hint="Active only while the viewport has focus" checked={prefs.enabled} onChange={(enabled) => prefs.set({ enabled })} />
                <Slider label="Drive input scale" value={prefs.speed} min={0.1} max={1} step={0.05} onCommit={(speed) => prefs.set({ speed })} />
                <Slider label="Turn sensitivity" value={prefs.sensitivity} min={0.1} max={1} step={0.05} onCommit={(sensitivity) => prefs.set({ sensitivity })} />
                <Slider label="Maximum speed" value={c.max_speed} min={0.02} max={0.25} step={0.01} unit="m/s" onCommit={(max_speed) => configure({ max_speed })} />
                <Slider label="Acceleration" value={c.acceleration} min={0.05} max={2} step={0.05} unit="m/s²" onCommit={(acceleration) => configure({ acceleration })} />
                <Slider label="Deceleration" value={c.deceleration} min={0.1} max={3} step={0.1} unit="m/s²" onCommit={(deceleration) => configure({ deceleration })} />
              </div>
            </Card>
            <Card title="Servo model">
              <div className="space-y-3">
                <Slider label="Servo speed" value={c.servo_speed} min={20} max={400} step={10} unit="°/s" onCommit={(servo_speed) => configure({ servo_speed })} />
                <Slider label="Servo acceleration" value={c.servo_accel} min={50} max={3000} step={50} unit="°/s²" onCommit={(servo_accel) => configure({ servo_accel })} />
                <Slider label="Response delay" value={c.servo_delay_ms} min={0} max={1000} step={10} unit="ms" onCommit={(servo_delay_ms) => configure({ servo_delay_ms })} />
                <Slider label="Travel range" value={c.travel_scale} min={0.2} max={1} step={0.05} unit="×" onCommit={(travel_scale) => configure({ travel_scale })} />
              </div>
            </Card>
            <JointLog />
          </div>
        );
      }}</WithState>
      <KeyBindings open={mapping} onClose={() => setMapping(false)} />
    </div>
  );
}

function JointLog() {
  const [joint, setJoint] = useState('left_shoulder');
  const q = useResource<{ t: number; target: number; source: string }[]>('joint-history', `/joints/${joint}/history`, 1000);
  const joints = useSim((s) => s.state?.joints) ?? [];
  return (
    <Card title="Command history" actions={<select aria-label="Joint" className="field !w-auto !py-1 text-xs" value={joint} onChange={(e) => setJoint(e.target.value)}>{joints.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}</select>}>
      {q.data?.length ? <ul className="m-0 max-h-44 list-none overflow-auto p-0 font-mono text-[11px]">{[...q.data].reverse().map((h, i) => <li key={i} className="flex justify-between"><span>t={h.t}s</span><span>→ {h.target}°</span><span className="text-muted">{h.source}</span></li>)}</ul> : <span className="label">No commands for this joint yet.</span>}
    </Card>
  );
}
