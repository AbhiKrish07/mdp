import { Activity, AudioLines, Bot, Camera, Cpu, Gamepad2, LayoutDashboard, LineChart, OctagonX, Orbit, ScrollText, ShieldCheck } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import { api, useMicActive, useSim } from '@desk/simulation-client';
import { act, Button, cx, Loading, SimBadge, Status } from '@desk/ui';
import { Home } from './screens/Home';
import { Control } from './screens/Control';

const Sensors = lazy(() => import('./screens/Sensors'));
const AudioLab = lazy(() => import('./screens/AudioLab'));
const Vision = lazy(() => import('./screens/Vision'));
const Physics = lazy(() => import('./screens/Physics'));
const Telemetry = lazy(() => import('./screens/Telemetry'));
const AIConsole = lazy(() => import('./screens/AIConsole'));
const Device = lazy(() => import('./screens/Device'));
const Logs = lazy(() => import('./screens/Logs'));
const Safety = lazy(() => import('./screens/Safety'));

const NAV = [
  ['/', 'Simulator', LayoutDashboard, Home], ['/control', 'Robot control', Gamepad2, Control], ['/sensors', 'Sensor lab', Activity, Sensors],
  ['/audio', 'Audio lab', AudioLines, AudioLab], ['/vision', 'Vision lab', Camera, Vision], ['/physics', 'Robot physics', Orbit, Physics],
  ['/telemetry', 'Telemetry', LineChart, Telemetry], ['/ai', 'AI console', Bot, AIConsole], ['/device', 'Device config', Cpu, Device],
  ['/logs', 'Logs & diagnostics', ScrollText, Logs], ['/safety', 'Awareness & safety', ShieldCheck, Safety],
] as const;

function TopBar() {
  const connection = useSim((s) => s.connection);
  const latency = useSim((s) => s.latencyMs);
  const sim = useSim((s) => s.state?.simulation);
  const robot = useSim((s) => s.state?.robot);
  const mic = useSim((s) => s.state?.audio.mic_enabled);
  const cam = useSim((s) => s.state?.camera.live);
  const realMic = useMicActive((s) => s.active);
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2">
      <Status tone={connection === 'open' ? 'ok' : 'bad'}>{connection === 'open' ? `Connected${latency === null ? '' : ` · ${latency} ms`}` : 'Disconnected'}</Status>
      {robot && <Status tone={robot.state === 'ready' ? 'ok' : 'bad'}>{robot.activity}</Status>}
      {sim && <span className="font-mono text-xs text-muted">t = {sim.time.toFixed(1)} s {sim.paused ? '· paused' : `· ×${sim.config.speed}`}{sim.recording && ' · recording'}{sim.replaying && ' · replaying'}</span>}
      <SimBadge />
      {mic && <Status tone="warn">Virtual mic on</Status>}
      {realMic && <Status tone="bad">Computer microphone ACTIVE</Status>}
      {cam && <Status tone="accent">Virtual camera live</Status>}
      <span className="flex-1" />
      {sim?.estop
        ? <Button variant="primary" onClick={() => act(api('/control/estop/release', 'POST'), 'Emergency stop released')}>Release emergency stop</Button>
        : <Button variant="danger" onClick={() => act(api('/control/estop', 'POST'))}><OctagonX size={15} />Emergency stop</Button>}
    </header>
  );
}

export function App() {
  return (
    <div className="flex h-dvh">
      <nav aria-label="Main" className="flex w-14 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-2 lg:w-52">
        <div className="mb-3 hidden px-2 pt-1 lg:block"><div className="font-semibold tracking-tight">Desk Companion</div><div className="label">Engineering simulator</div></div>
        {NAV.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end title={label} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] no-underline', isActive ? 'bg-raised text-ink' : 'text-muted hover:text-ink')}>
            <Icon size={17} className="shrink-0" /><span className="hidden lg:inline">{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="min-h-0 flex-1 overflow-auto p-4">
          <Suspense fallback={<Loading />}>
            <Routes>
              {NAV.map(([to, , , Screen]) => <Route key={to} path={to} element={<Screen />} />)}
              <Route path="*" element={<Home />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
