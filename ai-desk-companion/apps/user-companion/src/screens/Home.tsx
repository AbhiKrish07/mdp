import { ArrowUp, BellRing, Camera, Check, Hand, Mic, Minus, ScanFace, Timer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Conversation, Focus, Preferences, Task } from '@desk/shared-types';
import { api, useResource, useSim } from '@desk/simulation-client';
import { act, Button, Card, Empty, Loading, Query, Status } from '@desk/ui';
import { RobotScene } from '@desk/ui/scene';
import { localDate, post } from '../lib';
import { CheckIns, DayRecap, DeskMemory, TaskList } from '../parts';

const greeting = (h = new Date().getHours()) => (h < 12 ? 'Good Morning' : h < 18 ? 'Good Afternoon' : 'Good Evening');
const round = 'grid size-10 place-items-center rounded-full border border-white/10 bg-white/5 text-[#ff7a52]';

/** Dark welcome panel with the live robot and a single ask box. */
function Hero({ name }: { name: string }) {
  const [text, setText] = useState('');
  const navigate = useNavigate();
  const ask = async () => {
    if (!text.trim()) return navigate('/companion');
    const r = await act(api('/ai/chat', 'POST', { message: text.trim() }));
    if (r) navigate('/companion');
  };
  return (
    <section className="studio relative flex min-h-[30rem] flex-col justify-end overflow-hidden rounded-[28px] p-5 lg:min-h-[34rem]">
      <div className="absolute inset-x-0 top-0 h-[62%]"><RobotScene showDesk={false} background="#080808" options={{ view: 'iso', facing: true }} label="Your virtual companion" /></div>
      <h2 className="serif pointer-events-none relative m-0 mb-4 text-[30px] leading-[1.12] uppercase">{greeting()},<br />{name || 'welcome back'}</h2>
      <form className="relative rounded-2xl border border-white/10 bg-white/[0.04] p-3 focus-within:border-[#e8905a]/70" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <input aria-label="Ask your companion" className="w-full border-0 bg-transparent pb-6 text-sm text-white outline-none focus-visible:outline-none placeholder:text-white/40" placeholder="Ask about your desk, tasks or focus…" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Wave" className={round} onClick={() => post('/gestures/wave_both')}><Hand size={16} /></button>
          <span className="flex-1" />
          <Link aria-label="Voice" to="/companion" className={round}><Mic size={16} /></Link>
          <button type="submit" aria-label="Ask" className="orange grid size-10 place-items-center rounded-full border-0"><ArrowUp size={16} /></button>
        </div>
      </form>
    </section>
  );
}

function Unit({ part, name, rows, onCheck, action }: { part: string; name: string; rows: [string, string][]; onCheck: () => void; action: string }) {
  return (
    <div className="panel flex min-w-0 flex-col p-3">
      <div className="serif text-[10px] tracking-widest text-accent uppercase">{part}</div>
      <div className="serif text-lg">{name}</div>
      <dl className="my-2 grid grid-cols-2 gap-x-2">{rows.map(([k, v]) => <div key={k}><dt className="label !text-[10px]">{k}</dt><dd className="serif m-0 text-base capitalize">{v}</dd></div>)}</dl>
      <button type="button" className="cut serif mt-auto border-0 bg-[#2b2a2f] py-2 text-[10px] tracking-widest text-white uppercase hover:bg-accent" onClick={onCheck}>{action}</button>
    </div>
  );
}

function StatusCard() {
  const s = useSim((x) => x.state);
  const navigate = useNavigate();
  if (!s) return <Loading />;
  const rows: [string, string][] = [['Status', s.robot.activity], ['Battery', `${Math.round(s.batteries.head.charge)} %`], ['Holding', s.objects.find((o) => o.id === s.holding?.id)?.name ?? 'Nothing']];
  return (
    <section className="panel rise overflow-hidden p-4">
      <div className="mb-1 flex items-center justify-between"><h2 className="serif m-0 text-lg">Robot status</h2><Link className="serif text-[11px] tracking-widest text-accent uppercase no-underline" to="/robot">View all</Link></div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-2">
        <dl className="m-0 flex flex-col justify-center gap-3">{rows.map(([k, v]) => <div key={k}><dt className="serif text-[10px] tracking-widest text-accent uppercase">{k}</dt><dd className="m-0 font-medium break-words">{v}</dd></div>)}</dl>
        <div className="h-52"><RobotScene showDesk={false} background="#ffffff" options={{ view: 'front', facing: true }} label="Current robot pose" /></div>
      </div>
      <button type="button" onClick={() => navigate('/robot')} className="cut serif w-full border-0 bg-[#2b2a2f] py-3 text-[11px] tracking-[0.2em] text-white uppercase hover:bg-accent">Check current status</button>
    </section>
  );
}

function Controls() {
  const s = useSim((x) => x.state);
  if (!s) return null;
  const checks = s.simulation.config.awareness_enabled as boolean;
  const tiles: [string, typeof Camera, boolean, string, () => void][] = [
    ['Camera', Camera, s.camera.live, s.privacy.switch ? 'Locked' : s.camera.live ? 'On' : 'Off', () => post('/camera/config', { changes: { shutter_closed: s.camera.live, on: true } })],
    ['Microphone', Mic, s.audio.mic_enabled, s.privacy.switch ? 'Locked' : s.audio.mic_enabled ? 'On' : 'Off', () => post('/audio/config', { changes: { mic_enabled: !s.audio.mic_enabled } })],
    ['Check-ins', BellRing, checks, checks ? 'Active' : 'Paused', () => post('/simulation/config', { changes: { awareness_enabled: !checks } })],
    ['Face follow', ScanFace, s.simulation.config.face_tracking as boolean, s.simulation.config.face_tracking ? 'Active' : 'Off', () => post('/simulation/config', { changes: { face_tracking: !s.simulation.config.face_tracking } })],
  ];
  return (
    <section>
      <h2 className="serif mt-1 mb-2 text-lg">Desk controls</h2>
      <div className="grid grid-cols-2 gap-3">
        {tiles.map(([name, Icon, on, state, toggle]) => (
          <button key={name} type="button" aria-pressed={on} onClick={toggle} className="panel flex flex-col gap-5 p-3 text-left text-ink">
            <span className="flex items-center justify-between gap-2"><span className="font-semibold">{name}</span><Icon size={18} className="shrink-0 text-accent" /></span>
            <span className="flex items-center justify-between rounded-lg border border-line px-2.5 py-1.5 text-xs">{state}<span className={`grid size-5 place-items-center rounded-full text-white ${on ? 'bg-ok' : 'bg-muted/50'}`}>{on ? <Check size={12} /> : <Minus size={12} />}</span></span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Home() {
  const s = useSim((x) => x.state);
  const connection = useSim((x) => x.connection);
  const navigate = useNavigate();
  const tasks = useResource<Task[]>('tasks');
  const focus = useResource<Focus[]>('focus');
  const conversations = useResource<Conversation[]>('conversations');
  const prefs = useResource<Preferences>('preferences');
  const open = tasks.data?.filter((t) => !t.completed).length;
  const focused = focus.data?.filter((f) => f.completed && localDate(new Date(f.started_at)) === localDate()).reduce((a, f) => a + f.minutes, 0);
  const joint = (id: string) => `${s!.joints.find((j) => j.id === id)!.current.toFixed(0)}°`;
  return (
    <div className="grid items-start gap-4 pb-4 lg:grid-cols-[minmax(0,400px)_1fr]">
      <div className="lg:sticky lg:top-0"><Hero name={prefs.data?.user_name ?? ''} /></div>
      <div className="min-w-0 space-y-4">
        <StatusCard />
        <div className="flex justify-center"><span className="key rounded-full border border-line px-3 py-1"><Status tone={connection === 'open' ? 'ok' : 'bad'}>{connection === 'open' ? 'System Online' : 'Offline'}</Status></span></div>
        <Controls />
        <div className="panel grid grid-cols-3 divide-x divide-line py-3 text-center">
          {([['At desk', s ? Math.round(s.awareness.desk_minutes) : '—', 'min'], ['Focused today', focused ?? '—', 'min'], ['Open tasks', open ?? '—', '']] as const).map(([l, v, u]) => (
            <div key={l}><div className="label">{l}</div><div className="serif text-4xl">{v}<span className="label ml-1">{u}</span></div></div>
          ))}
        </div>
        <CheckIns />
        <section>
          <div className="mb-2 flex items-baseline justify-between"><h2 className="serif m-0 text-xl">{prefs.data?.device_name ?? 'My Companion'}</h2><Link className="label" to="/robot">Robot details</Link></div>
          {s ? (
            <div className="grid grid-cols-2 gap-3">
              <Unit part="Detachable module" name="Head" rows={[['Battery', `${Math.round(s.batteries.head.charge)}%`], ['Temp', `${s.batteries.head.temperature.toFixed(0)}°C`]]} action="Check unit" onCheck={() => navigate('/robot')} />
              <Unit part="Base module" name="Body" rows={[['Battery', `${Math.round(s.batteries.body.charge)}%`], ['Link', s.link.state]]} action="Check unit" onCheck={() => navigate('/robot')} />
              <Unit part="Gripper arm" name="Left arm" rows={[['Shoulder', joint('left_shoulder')], ['Elbow', joint('left_elbow')]]} action="Wave" onCheck={() => void post('/gestures/wave_left')} />
              <Unit part="Gripper arm" name="Right arm" rows={[['Shoulder', joint('right_shoulder')], ['Elbow', joint('right_elbow')]]} action="Wave" onCheck={() => void post('/gestures/wave_right')} />
            </div>
          ) : <Loading />}
        </section>
        <Button className="w-full" onClick={() => void post('/focus', { minutes: 25, label: 'Focus' }, '25-minute focus started')}><Timer size={15} />Start a 25-minute focus session</Button>
        <DeskMemory />
        <DayRecap />
        <Card title="Upcoming tasks" actions={<Link className="label" to="/planner">Planner</Link>}><TaskList filter={(t) => !t.completed} limit={5} /></Card>
        <Card title="Recent conversations" actions={<Link className="label" to="/companion">Open</Link>}>
          <Query q={conversations} empty={<Empty title="No conversations yet" />}>{(c) => <ul className="m-0 list-none p-0">{c.slice(0, 4).map((x) => <li key={x.id} className="truncate border-t border-line py-2 first:border-0">{x.title}</li>)}</ul>}</Query>
        </Card>
      </div>
    </div>
  );
}
