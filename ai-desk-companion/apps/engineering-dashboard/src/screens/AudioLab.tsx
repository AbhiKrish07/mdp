import { Mic, MicOff, Volume2 } from 'lucide-react';
import { useState } from 'react';
import { speakerTest, useRealMic, useResource, useSim } from '@desk/simulation-client';
import { Button, Card, Meter, Select, SimBadge, Slider, Stat, Status, Tabs, Toggle, Waveform } from '@desk/ui';
import { post, WithState } from '../shared';

const set = (changes: Record<string, number | boolean | string>) => post('/audio/config', { changes });

function Real() {
  const [gain, setGain] = useState(1);
  const [sens, setSens] = useState(0.6);
  const mic = useRealMic(gain, sens);
  const l = mic.levels;
  return (
    <Card title="Computer microphone (real)" actions={mic.status === 'live' ? <Status tone="bad">Microphone ACTIVE</Status> : <Status tone="muted">{mic.status}</Status>}>
      <p className="label mt-0">Processed locally in this tab for level monitoring. Nothing is recorded, stored or uploaded.</p>
      <div className="mb-3 flex gap-2">
        {mic.status === 'live' || mic.status === 'requesting'
          ? <Button variant="danger" onClick={mic.stop}><MicOff size={15} />Disable microphone</Button>
          : <Button variant="primary" onClick={() => void mic.start()}><Mic size={15} />Allow microphone</Button>}
      </div>
      {mic.status === 'denied' && <p role="alert" className="text-bad">Permission was denied. Allow microphone access in your browser's site settings and try again.</p>}
      {mic.status === 'unavailable' && <p role="alert" className="text-bad">No usable microphone was found.</p>}
      <div className="space-y-3">
        <Waveform samples={l?.wave} label="Live waveform" />
        <Waveform samples={l?.spectrum} bars label="Frequency spectrum" />
        <Meter value={l?.level ?? 0} label="Input level" tone={l?.voice ? 'ok' : 'accent'} />
        <div className="grid grid-cols-2 gap-3"><Stat label="Estimated volume" value={l?.db ?? '—'} unit="dBFS" /><Stat label="Voice activity" value={l ? (l.voice ? 'Detected' : 'Quiet') : '—'} /></div>
        <Slider label="Microphone gain" value={gain} min={0} max={4} step={0.1} unit="×" onCommit={setGain} />
        <Slider label="Sensitivity" value={sens} min={0} max={1} step={0.05} onCommit={setSens} />
      </div>
    </Card>
  );
}

function Latency() {
  const q = useResource<{ sim_time: number; transcript: string; ai_ms: number; total_ms: number }[]>('voice', '/voice/latency');
  const last = q.data?.[q.data.length - 1];
  return <div className="rounded-lg bg-raised p-3 text-xs"><div className="label">Voice loop (transcript → reply delivered)</div>{last ? <div>“{last.transcript}” · AI {last.ai_ms} ms · total {last.total_ms} ms</div> : <div className="label">No wake-word request yet.</div>}</div>;
}

function Simulated() {
  const frame = useSim((s) => s.audio);
  const speech = useSim((s) => s.speech);
  const [text, setText] = useState('Hey companion, what do you see on the desk?');
  return (
    <WithState>{({ audio }) => (
      <Card title="Simulated microphone" actions={<><SimBadge /><Status tone={audio.mic_enabled ? 'warn' : 'muted'}>{audio.mic_enabled ? 'Virtual mic on' : 'off'}</Status></>}>
        <div className="space-y-3">
          <Toggle label="Virtual microphone" checked={audio.mic_enabled} onChange={(mic_enabled) => set({ mic_enabled })} />
          <Waveform samples={audio.mic_enabled ? frame?.waveform : undefined} label="Simulated waveform" />
          <Meter value={audio.mic_enabled ? (frame?.level ?? 0) : 0} label="Simulated input level" tone={frame?.voice ? 'ok' : 'accent'} />
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Volume" value={audio.mic_enabled && frame ? frame.db : '—'} unit="dBFS" />
            <Stat label="VAD threshold" value={frame?.threshold_db ?? '—'} unit="dBFS" />
            <Stat label="Voice activity" value={audio.mic_enabled && frame?.voice ? 'Detected' : 'None'} />
          </div>
          <Toggle label="Require wake word “Hey companion”" hint="On: wake phrase is answered by the voice loop. Off: push-to-talk, transcript goes to the chat box" checked={audio.wake_word_enabled} onChange={(wake_word_enabled) => set({ wake_word_enabled })} />
          <Latency />
          <Select label="Test signal" value={audio.signal} options={['silence', 'tone', 'noise', 'speech']} onChange={(signal) => set({ signal })} />
          <Slider label="Tone frequency" value={audio.tone_hz} min={50} max={2000} step={10} unit="Hz" onCommit={(tone_hz) => set({ tone_hz })} />
          <Slider label="Microphone gain" value={audio.gain} min={0} max={4} step={0.1} unit="×" onCommit={(gain) => set({ gain })} />
          <Slider label="Sensitivity" value={audio.sensitivity} min={0} max={1} step={0.05} onCommit={(sensitivity) => set({ sensitivity })} />
          <Slider label="Background noise" value={audio.noise} min={0} max={1} step={0.01} onCommit={(noise) => set({ noise })} />
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void post('/audio/utterance', { text }); }}>
            <input aria-label="Utterance" className="field" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
            <Button type="submit" variant="primary" disabled={!audio.mic_enabled || !text.trim()}>Speak (simulated)</Button>
          </form>
          <div className="rounded-lg bg-raised p-3"><div className="label">Simulated speech recognition</div>{speech ? <div>“{speech.transcript}” <span className="label">confidence {Math.round(speech.confidence * 100)}%</span></div> : <div className="label">No transcript yet.</div>}</div>
        </div>
      </Card>
    )}</WithState>
  );
}

export default function AudioLab() {
  const [mode, setMode] = useState<'sim' | 'real'>('sim');
  return (
    <div className="max-w-5xl space-y-4">
      <Tabs tabs={[['sim', 'Simulated microphone'], ['real', 'Computer microphone']]} value={mode} onChange={setMode} />
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        {mode === 'sim' ? <Simulated /> : <Real />}
        <WithState>{({ audio }) => (
          <div className="space-y-4">
            <Card title="Speaker">
              <div className="space-y-3">
                <Slider label="Speaker volume" value={audio.speaker_volume} min={0} max={1} step={0.05} onCommit={(speaker_volume) => set({ speaker_volume })} />
                <Button onClick={() => speakerTest(audio.speaker_volume)}><Volume2 size={15} />Play test chime</Button>
                <div className="label">Plays through this computer's speakers.</div>
              </div>
            </Card>
            <Card title="Assistant state">
              <Tabs tabs={[['idle', 'Idle'], ['listening', 'Listening'], ['thinking', 'Thinking'], ['speaking', 'Speaking']]} value={audio.assistant_state} onChange={(assistant_state) => set({ assistant_state })} />
              <div className="label mt-2">The virtual face reflects this state.</div>
            </Card>
          </div>
        )}</WithState>
      </div>
    </div>
  );
}
