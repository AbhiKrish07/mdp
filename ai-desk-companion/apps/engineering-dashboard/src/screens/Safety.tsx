import { useState } from 'react';
import { api, sendIntent, useResource } from '@desk/simulation-client';
import { act, Button, Card, Query, SimBadge, Slider, Stat, Status, Toggle } from '@desk/ui';
import { configure, post, Viewport, WithState } from '../shared';

interface Body { adapter: string; link: string; intents: string[] }
type Calibration = Record<string, { offset_deg: number; min: number; max: number }>;

export default function Safety() {
  const body = useResource<Body>('body', '/body/status');
  const calibration = useResource<Calibration>('calibration');
  const [last, setLast] = useState('');
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <div className="min-w-0 space-y-4">
        <Viewport className="h-[48vh] min-h-80" />
        <Card title="Named body commands" actions={<span className="label">adapter: {body.data?.adapter ?? '…'} · each carries an ID, timestamp and 1 s expiry</span>}>
          <div className="flex flex-wrap gap-1.5">{body.data?.intents.map((i) => <Button key={i} className="font-mono !text-[11px]" onClick={() => void act(sendIntent(i)).then((r) => r && setLast(i))}>{i}</Button>)}</div>
          {last && <p className="label mb-0">Last accepted: {last}</p>}
          <Button className="mt-2" onClick={() => void act(api('/body/command', 'POST', { id: `stale-${Date.now()}`, intent: 'WAVE_LEFT', issued_at: 0 }))}>Send a stale command (should be rejected)</Button>
        </Card>
        <Card title="Servo calibration (config/calibration.json)" actions={<Button onClick={() => void act(api('/calibration/reload', 'POST'), 'Calibration reloaded, simulation reset').then(() => calibration.refetch())}>Reload file</Button>}>
          <Query q={calibration}>{(c) => <table className="w-full text-xs"><thead className="label"><tr><th className="text-left">Joint</th><th>Offset (serial adapter)</th><th>Min</th><th>Max</th></tr></thead><tbody>{Object.entries(c).map(([n, v]) => <tr key={n}><td>{n}</td><td className="text-center font-mono">{v.offset_deg}°</td><td className="text-center font-mono">{v.min}°</td><td className="text-center font-mono">{v.max}°</td></tr>)}</tbody></table>}</Query>
        </Card>
      </div>
      <WithState>{(s) => {
        const c = s.simulation.config as Record<string, number & boolean>;
        const person = (patch: object) => post('/presence', patch);
        return (
          <div className="min-w-0 space-y-4">
            <Card title="Head–body link" actions={<Status tone={s.link.state === 'docked' ? 'ok' : s.link.state === 'disconnected' ? 'bad' : 'warn'}>{s.link.state}</Status>}>
              <Toggle label="Interrupt heartbeat (cable fault)" hint="Watchdog trips after 500 ms. Motion never resumes by itself." checked={s.link.fault} onChange={(fault) => post('/link', { fault })} />
              <Toggle label="Head docked" checked={s.robot.docked} onChange={(docked) => post('/device', { docked })} />
            </Card>
            <Card title="Physical privacy switch" actions={<SimBadge />}>
              <Toggle label="Switch ON (cuts camera and microphone)" hint="Simulates flipping the hardware switch. No app or AI setting overrides it." checked={s.privacy.switch} onChange={(on) => post('/hardware/privacy-switch', { on })} />
              <div className="flex gap-4"><Status tone={s.privacy.camera_indicator ? 'accent' : 'muted'}>Camera light</Status><Status tone={s.privacy.mic_indicator ? 'warn' : 'muted'}>Mic light</Status></div>
            </Card>
            <Card title="Virtual user" actions={<Status tone={s.awareness.face_detected ? 'ok' : 'muted'}>{s.awareness.face_detected ? 'Face detected' : 'No face'}</Status>}>
              <Toggle label="User at the desk" checked={s.user.present} onChange={(present) => person({ present })} />
              <Slider label="Direction (+ is robot's left)" value={s.user.bearing_deg} min={-90} max={90} unit="°" onCommit={(bearing_deg) => person({ bearing_deg })} />
              <Slider label="Distance" value={s.user.distance_cm} min={20} max={300} unit="cm" onCommit={(distance_cm) => person({ distance_cm })} />
              <Toggle label="Head follows face" hint="Virtual only: the R1 design has no neck actuator" checked={c.face_tracking} onChange={(face_tracking) => configure({ face_tracking })} />
            </Card>
            <Card title="Awareness rules" actions={<span className="label">fixed rules, no learning</span>}>
              <div className="mb-3 grid grid-cols-3 gap-2"><Stat label="At desk" value={s.awareness.desk_minutes} unit="min" /><Stat label="Quiet" value={s.awareness.idle_minutes} unit="min" /><Stat label="Away" value={s.awareness.away_minutes} unit="min" /></div>
              <Toggle label="Rules enabled" checked={c.awareness_enabled} onChange={(awareness_enabled) => configure({ awareness_enabled })} />
              <Slider label="Break reminder" value={c.break_after_min} min={1} max={240} unit="min" onCommit={(break_after_min) => configure({ break_after_min })} />
              <Slider label="Quiet check-in" value={c.idle_checkin_min} min={1} max={240} unit="min" onCommit={(idle_checkin_min) => configure({ idle_checkin_min })} />
              <Slider label="Away time that counts as a break" value={c.break_reset_min} min={0.5} max={60} step={0.5} unit="min" onCommit={(break_reset_min) => configure({ break_reset_min })} />
              <Toggle label="Nudge gesture on check-in" checked={c.checkin_gesture} onChange={(checkin_gesture) => configure({ checkin_gesture })} />
              <div className="mt-2 flex gap-2">{[15, 90].map((minutes) => <Button key={minutes} onClick={() => post('/awareness/advance', { minutes })}>Fast-forward {minutes} min</Button>)}</div>
              <ul className="mb-0 list-none p-0">{[...s.awareness.checkins].reverse().slice(0, 5).map((i) => <li key={i.id} className="flex items-center gap-2 border-t border-line py-1.5 text-xs"><span className="flex-1">{i.message}</span>{i.open && <Button onClick={() => post(`/awareness/checkins/${i.id}`, { action: 'dismiss' })}>Dismiss</Button>}</li>)}</ul>
            </Card>
          </div>
        );
      }}</WithState>
    </div>
  );
}
