import { Aperture } from 'lucide-react';
import { useState } from 'react';
import { api } from '@desk/simulation-client';
import { act, Button, Card, Empty, Select, SimBadge, Slider, Status, Toggle } from '@desk/ui';
import { RobotScene } from '@desk/ui/scene';
import { post, WithState } from '../shared';
import { Webcam } from './Webcam';

interface Result { ok: boolean; summary: string; mode: string; sim_time: number; detections: { id: string; name: string; distance_cm: number; confidence: number }[] }
const set = (changes: Record<string, number | boolean | string>) => post('/camera/config', { changes });

export default function Vision() {
  const [mode, setMode] = useState('describe_scene');
  const [target, setTarget] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const capture = async () => {
    setBusy(true);
    const r = await act(api<Result>('/camera/capture', 'POST', { mode, object_id: target }));
    if (r) setResult(r);
    setBusy(false);
  };
  return (
    <WithState>{(s) => {
      const c = s.camera;
      const [w, h] = c.resolution.split('x').map(Number);
      return (
        <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
          <div className="min-w-0 space-y-4">
            <Card title="Camera preview" actions={<><SimBadge /><Status tone={c.live ? 'ok' : 'bad'}>{c.live ? `${c.resolution} @ ${c.fps} fps` : c.shutter_closed ? 'Privacy shutter closed' : 'Camera off'}</Status></>}>
              <div className="mx-auto max-w-3xl overflow-hidden rounded-lg bg-black" style={{ aspectRatio: `${w} / ${h}` }}>
                {c.live ? (
                  <div className="h-full" style={{ filter: `brightness(${c.brightness * 2 ** (c.exposure / 2)}) contrast(${c.contrast})` }}>
                    <RobotScene options={{ camera: 'first', hidden: ['head', 'head_screen'] }} background="#cdd2d4" label="Synthetic view from the virtual camera" />
                  </div>
                ) : <div className="grid h-full place-items-center text-neutral-400">No image: {c.shutter_closed ? 'shutter closed' : 'camera off'}</div>}
              </div>
              <div className="label mt-2">Synthetic rendering of the virtual desk. This is not a physical camera.</div>
            </Card>
            <Webcam />
            <Card title="Vision result">
              {result ? (
                <div className="space-y-2" data-testid="vision-result">
                  <Status tone={result.ok ? 'ok' : 'warn'}>{result.mode.replace(/_/g, ' ')} · t={result.sim_time}s · mock analysis</Status>
                  <p className="m-0">{result.summary}</p>
                  {result.detections.map((d) => <div key={d.id} className="flex justify-between font-mono text-xs"><span>{d.name}</span><span>{d.distance_cm} cm</span><span>{Math.round(d.confidence * 100)}%</span></div>)}
                </div>
              ) : <Empty title="Nothing captured yet" hint="Pick a mode and capture an image." />}
            </Card>
          </div>
          <div className="min-w-0 space-y-4">
            <Card title="Scene and capture">
              <div className="h-56 overflow-hidden rounded-lg"><RobotScene options={{ view: 'top' }} onPickObject={setTarget} pickedObject={target} label="Top view for selecting objects" /></div>
              <div className="mt-3 space-y-3">
                <Select label="Target object" value={target ?? ''} options={[['', 'Whole view'], ...s.objects.map((o) => [o.id, o.name] as [string, string])]} onChange={(v) => setTarget(v || null)} />
                <Select label="Vision task" value={mode} options={[['describe_scene', 'Scene description'], ['identify', 'Object identification'], ['read_document', 'Document reading'], ['explain_diagram', 'Diagram explanation']]} onChange={setMode} />
                <Button variant="primary" className="w-full" disabled={busy || !c.live} onClick={() => void capture()}><Aperture size={15} />{busy ? 'Capturing…' : 'Capture image'}</Button>
                <div className="label">In view: {c.visible.map((v) => `${v.name} (${v.distance_cm.toFixed(0)} cm)`).join(', ') || 'nothing'}</div>
                <Slider label="Head yaw" value={s.robot.head_yaw} min={-60} max={60} unit="°" onCommit={(yaw) => post('/control/head', { yaw })} />
                <div className="flex gap-2"><Button onClick={() => post('/control/drive', { angular: 1 })}>Nudge left</Button><Button onClick={() => post('/control/drive', { angular: -1 })}>Nudge right</Button></div>
              </div>
            </Card>
            <Card title="Camera settings">
              <div className="space-y-3">
                <Toggle label="Camera power" checked={c.on} onChange={(on) => set({ on })} />
                <Toggle label="Privacy shutter closed" checked={c.shutter_closed} onChange={(shutter_closed) => set({ shutter_closed })} />
                <Select label="Resolution" value={c.resolution} options={['640x480', '1280x720', '1920x1080', '2304x1296']} onChange={(resolution) => set({ resolution })} />
                <Slider label="Frame rate" value={c.fps} min={1} max={60} unit="fps" onCommit={(fps) => set({ fps })} />
                <Slider label="Exposure" value={c.exposure} min={-2} max={2} step={0.1} unit="EV" onCommit={(exposure) => set({ exposure })} />
                <Slider label="Brightness" value={c.brightness} min={0.2} max={2} step={0.05} unit="×" onCommit={(brightness) => set({ brightness })} />
                <Slider label="Contrast" value={c.contrast} min={0.2} max={2} step={0.05} unit="×" onCommit={(contrast) => set({ contrast })} />
                <Slider label="Field of view" value={c.fov} min={40} max={120} unit="°" onCommit={(fov) => set({ fov })} />
              </div>
            </Card>
          </div>
        </div>
      );
    }}</WithState>
  );
}
