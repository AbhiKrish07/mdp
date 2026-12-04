import { useSim } from '@desk/simulation-client';
import { Button, Card, GrabControls, Loading, Meter, Stat, Status, Toggle } from '@desk/ui';
import { RobotScene } from '@desk/ui/scene';
import { post } from '../lib';

const MOVES: [string, string][] = [['wave_left', 'Wave left'], ['wave_right', 'Wave right'], ['wave_both', 'Wave'], ['point', 'Point'], ['nudge', 'Nudge'], ['reach', 'Reach'], ['neutral', 'Rest']];
const FACES = ['neutral', 'happy', 'curious', 'focused', 'sleepy', 'surprised'];

export default function Robot() {
  const s = useSim((x) => x.state);
  if (!s) return <Loading label="Finding your companion" />;
  const grip = (angle: number, side?: string) => post('/pose', { label: 'hands', targets: Object.fromEntries((side ? [side] : ['left', 'right']).map((k) => [`${k}_gripper`, angle])) });
  const max = s.joints.find((j) => j.id === 'left_gripper')!.max;
  return (
    <div className="grid gap-4 pb-4 lg:grid-cols-[1.2fr_1fr]">
      <div className="panel h-[26rem] overflow-hidden lg:sticky lg:top-0 lg:h-[34rem] lg:self-start"><RobotScene showDesk={false} background="#e8e7e2" options={{ facing: true }} /></div>
      <div className="space-y-4">
        <Card title="Work progress" actions={<span className="label">{s.robot.activity}</span>}>
          {([['Head charge', s.batteries.head.charge / 100, 'ok'], ['Body charge', s.batteries.body.charge / 100, 'accent'], ['Next break', s.awareness.desk_minutes / (s.simulation.config.break_after_min as number), 'warn']] as const).map(([l, v, tone]) => (
            <div key={l} className="mb-2.5"><div className="mb-1 flex justify-between"><span className="label">{l}</span><span className="serif">{Math.round(Math.min(1, v) * 100)}%</span></div><Meter label={l} value={v} tone={tone} /></div>
          ))}
        </Card>
        <Card title="Health overview" actions={<span className="label">simulated</span>}>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Head temp" value={s.batteries.head.temperature.toFixed(0)} unit="°C" /><Stat label="Body temp" value={s.batteries.body.temperature.toFixed(0)} unit="°C" /><Stat label="Runtime" value={s.batteries.head.runtime_min} unit="min" />
            <Stat label="At desk" value={Math.round(s.awareness.desk_minutes)} unit="min" /><Stat label="Joints OK" value={s.joints.filter((j) => !j.fault).length} unit="/ 6" /><Stat label="Link" value={s.link.state} />
          </div>
        </Card>
        <Card title="Pick something up"><GrabControls /></Card>
        <Card title="Gestures"><div className="flex flex-wrap gap-2">{MOVES.map(([id, l]) => <Button key={id} variant={s.gesture === id ? 'primary' : 'secondary'} onClick={() => post(`/gestures/${id}`)}>{l}</Button>)}</div></Card>
        <Card title="Hands">
          <div className="flex flex-wrap gap-2"><Button onClick={() => grip(max)}>Open both</Button><Button onClick={() => grip(0)}>Close both</Button><Button onClick={() => grip(max, 'left')}>Open left</Button><Button onClick={() => grip(0, 'left')}>Close left</Button><Button onClick={() => grip(max, 'right')}>Open right</Button><Button onClick={() => grip(0, 'right')}>Close right</Button></div>
        </Card>
        <Card title="Expression"><div className="flex flex-wrap gap-2">{FACES.map((f) => <Button key={f} className="capitalize" variant={s.robot.expression === f ? 'primary' : 'secondary'} onClick={() => post('/device', { expression: f })}>{f}</Button>)}</div></Card>
        <Card title="Device" actions={<Status tone={s.robot.state === 'ready' ? 'ok' : 'bad'}>{s.robot.state === 'ready' ? 'Healthy' : s.robot.state === 'estop' ? 'Stopped' : 'Needs attention'}</Status>}>
          <Toggle label="Head docked" hint="Arms rest while the head is detached" checked={s.robot.docked} onChange={(docked) => post('/device', { docked })} />
        </Card>
        <Card title="Privacy">
          <Toggle label="Camera shutter closed" checked={s.camera.shutter_closed} onChange={(shutter_closed) => post('/camera/config', { changes: { shutter_closed } })} />
          <Toggle label="Microphone on" hint="Virtual microphone" checked={s.audio.mic_enabled} onChange={(mic_enabled) => post('/audio/config', { changes: { mic_enabled } })} />
        </Card>
        <p className="label">This is a virtual companion. Walking and picking things up are simulated; your physical prototype stands on rigid legs.</p>
      </div>
    </div>
  );
}
