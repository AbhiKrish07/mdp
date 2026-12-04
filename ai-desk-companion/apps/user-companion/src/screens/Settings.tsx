import { Download, Mic, MicOff, Volume2 } from 'lucide-react';
import { useState } from 'react';
import type { AISettings, Preferences } from '@desk/shared-types';
import { api, speakerTest, useRealMic, useResource, useSim } from '@desk/simulation-client';
import { act, Button, Card, Meter, Query, Select, Slider, Status, Toggle } from '@desk/ui';
import { post } from '../lib';

const set = (values: Partial<Preferences>) => post('/preferences', { values });

function AI() {
  const q = useResource<AISettings>('ai', '/ai/settings');
  return (
    <Card title="Private AI">
      <Query q={q}>{(s) => (
        <div className="space-y-2">
          <Status tone="ok">Runs on this computer · {s.cloud_requests} cloud AI requests</Status>
          <Select label="Assistant" value={s.provider} options={[['local', 'Local AI'], ['mock', 'Basic replies']]} onChange={(provider) => post('/ai/settings', { provider })} />
          <Select label="Conversation model" value={s.model} options={[...new Set([s.model, ...s.available_models])]} onChange={(model) => post('/ai/settings', { model })} />
        </div>
      )}</Query>
    </Card>
  );
}

function MicTest() {
  const mic = useRealMic();
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {mic.status === 'live' || mic.status === 'requesting' ? <Button variant="danger" onClick={mic.stop}><MicOff size={14} />Turn off</Button> : <Button onClick={() => void mic.start()}><Mic size={14} />Test my microphone</Button>}
        {mic.status === 'live' && <Status tone="bad">Listening for level only</Status>}
        {mic.status === 'denied' && <span className="text-bad">Permission denied in the browser.</span>}
        {mic.status === 'unavailable' && <span className="text-bad">No microphone available.</span>}
      </div>
      <Meter label="Microphone level" value={mic.levels?.level ?? 0} tone={mic.levels?.voice ? 'ok' : 'accent'} />
    </div>
  );
}

function Awareness() {
  const s = useSim((x) => x.state);
  if (!s) return null;
  const c = s.simulation.config as Record<string, number & boolean>;
  const cfg = (changes: Record<string, number | boolean>) => post('/simulation/config', { changes });
  return (
    <Card title="Breaks and check-ins" actions={s.privacy.switch ? <Status tone="bad">Privacy switch on</Status> : undefined}>
      <Toggle label="Gentle check-ins" hint="Simple fixed rules. Nothing is learned about you." checked={c.awareness_enabled} onChange={(awareness_enabled) => cfg({ awareness_enabled })} />
      <Slider label="Break reminder after" value={c.break_after_min} min={1} max={240} unit="min" onCommit={(break_after_min) => cfg({ break_after_min })} />
      <Slider label="Quiet check-in after" value={c.idle_checkin_min} min={1} max={240} unit="min" onCommit={(idle_checkin_min) => cfg({ idle_checkin_min })} />
      <Toggle label="Nudge with arms" checked={c.checkin_gesture} onChange={(checkin_gesture) => cfg({ checkin_gesture })} />
      {s.privacy.switch && <p className="label">The switch on the device has cut the camera and microphone. Only the physical switch can restore them.</p>}
    </Card>
  );
}

export default function Settings() {
  const prefs = useResource<Preferences>('preferences');
  const audio = useSim((s) => s.state?.audio);
  const camera = useSim((s) => s.state?.camera);
  const [name, setName] = useState<string | null>(null);
  return (
    <Query q={prefs}>{(p) => (
      <div className="grid gap-4 pb-4 md:grid-cols-2">
        <Card title="Device pairing (simulated)" actions={<Status tone={p.paired ? 'ok' : 'muted'}>{p.paired ? 'Paired' : 'Not paired'}</Status>}>
          <label className="mb-2 block"><span className="label">Your name (used in the greeting)</span><input className="field" maxLength={40} defaultValue={p.user_name} onBlur={(e) => void set({ user_name: e.target.value.trim() })} /></label>
          <label className="block"><span className="label">Device name</span><input className="field" maxLength={40} value={name ?? p.device_name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name?.trim()) void set({ device_name: name.trim() }); setName(null); }} /></label>
          <Button className="mt-2" variant={p.paired ? 'secondary' : 'primary'} onClick={() => set({ paired: !p.paired })}>{p.paired ? 'Unpair' : 'Pair virtual device'}</Button>
        </Card>
        <AI />
        <Awareness />
        <Card title="Voice">
          <Toggle label="Spoken replies" hint="Uses this computer's speech synthesis" checked={p.voice_replies} onChange={(voice_replies) => set({ voice_replies })} />
          <Toggle label="Speech recognition (opt-in)" hint="Your browser vendor may send dictated audio to its servers" checked={p.speech_recognition} onChange={(speech_recognition) => set({ speech_recognition })} />
          {audio && <Slider label="Speaker volume" value={audio.speaker_volume} min={0} max={1} step={0.05} onCommit={(speaker_volume) => post('/audio/config', { changes: { speaker_volume } })} />}
          <Button className="mt-2" onClick={() => speakerTest(audio?.speaker_volume ?? 0.5)}><Volume2 size={14} />Test speaker</Button>
        </Card>
        <Card title="Microphone privacy">
          {audio && <Toggle label="Virtual microphone" checked={audio.mic_enabled} onChange={(mic_enabled) => post('/audio/config', { changes: { mic_enabled } })} />}
          <MicTest />
        </Card>
        <Card title="Camera privacy">
          {camera && <><Toggle label="Camera enabled" checked={camera.on} onChange={(on) => post('/camera/config', { changes: { on } })} /><Toggle label="Privacy shutter closed" checked={camera.shutter_closed} onChange={(shutter_closed) => post('/camera/config', { changes: { shutter_closed } })} /></>}
        </Card>
        <Card title="Memory and notifications">
          <Toggle label="Conversation memory" hint="Use earlier messages as context" checked={p.memory} onChange={(memory) => set({ memory })} />
          <Toggle label="Notifications" hint="Reminders and focus alerts while open" checked={p.notifications} onChange={(notifications) => set({ notifications })} />
          <Button className="mt-2" onClick={() => confirm('Permanently delete all conversations?') && void act(api('/data/conversations', 'DELETE'), 'Conversations deleted')}>Clear conversation history</Button>
        </Card>
        <Card title="Your data">
          <a className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] text-ink no-underline" href="/api/data/export" download><Download size={14} />Export as JSON</a>
        </Card>
        <Card title="Reset simulation">
          <p className="label mt-0">Returns the virtual robot and desk to their starting state. Your projects, tasks and notes are kept.</p>
          <Button onClick={() => post('/simulation/reset', { scenario: 'default' }, 'Simulation reset')}>Reset virtual robot</Button>
        </Card>
      </div>
    )}</Query>
  );
}
