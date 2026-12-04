import { Bot, CalendarDays, Camera, FolderOpen, Grip, House, MessageCircle, Mic, Settings2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { api, useMicActive, useSim } from '@desk/simulation-client';
import { act, Button, cx, Loading, Status } from '@desk/ui';
import { Home } from './screens/Home';
import { useReminderAlerts } from './lib';
import { Welcome } from './screens/Welcome';

const Companion = lazy(() => import('./screens/Companion'));
const Workspace = lazy(() => import('./screens/Workspace'));
const Planner = lazy(() => import('./screens/Planner'));
const RobotPage = lazy(() => import('./screens/Robot'));
const Settings = lazy(() => import('./screens/Settings'));

const NAV = [['/', 'Home', House, Home], ['/companion', 'Companion', MessageCircle, Companion], ['/workspace', 'Workspace', FolderOpen, Workspace], ['/planner', 'Planner', CalendarDays, Planner], ['/robot', 'Robot', Bot, RobotPage], ['/settings', 'Settings', Settings2, Settings]] as const;

export function App() {
  const robot = useSim((s) => s.state?.robot);
  const simMic = useSim((s) => s.state?.audio.mic_enabled);
  const camera = useSim((s) => s.state?.camera.live);
  const realMic = useMicActive((s) => s.active);
  const title = NAV.find((n) => n[0] === useLocation().pathname)?.[1] ?? 'Home';
  useReminderAlerts();
  const [welcomed, setWelcomed] = useState(() => localStorage.getItem('welcomed') === 'yes');
  const home = title === 'Home';
  if (home && !welcomed) return <Welcome onDone={() => { localStorage.setItem('welcomed', 'yes'); setWelcomed(true); }} />;
  return (
    <div className="glow flex h-dvh flex-col">
      <header className="flex items-center gap-2 px-4 pt-3 pb-2 md:gap-3 md:px-8">
        <Link to="/robot" aria-label="Robot overview" className="key grid size-10 place-items-center rounded-xl border border-line text-accent"><Grip size={18} /></Link>
        <h1 className="m-0 truncate text-xl">{home ? 'My Desk' : title}</h1>
        <span className="flex-1" />
        {(simMic || realMic) && <Status tone="bad"><Mic size={12} aria-label={realMic ? 'Microphone in use' : 'Virtual mic on'} /><span className="hidden sm:inline">{realMic ? 'Microphone in use' : 'Virtual mic on'}</span></Status>}
        {camera && <Status tone="accent"><Camera size={12} aria-label="Virtual camera on" /><span className="hidden sm:inline">Virtual camera on</span></Status>}
        <span className="label hidden sm:inline">Virtual device</span>
        {robot?.state === 'estop' && <Button variant="primary" onClick={() => act(api('/control/estop/release', 'POST'))}>Resume robot</Button>}
        {robot && robot.state !== 'estop' && <Button onClick={() => act(api('/control/estop', 'POST'), 'Robot stopped')}>Stop robot</Button>}
      </header>
      <main className="min-h-0 flex-1 overflow-auto px-4 pt-1 pb-28 md:px-8">
        <div className="mx-auto h-full max-w-5xl">
          <Suspense fallback={<Loading />}><Routes>{NAV.map(([to, , , S]) => <Route key={to} path={to} element={<S />} />)}<Route path="*" element={<Home />} /></Routes></Suspense>
        </div>
      </main>
      {!home && title !== 'Companion' && <Link to="/companion" className="orange fixed right-4 bottom-24 z-20 rounded-2xl px-5 py-2.5 text-sm font-medium no-underline">Ask Companion</Link>}
      <nav aria-label="Main" className="panel fixed bottom-3 left-1/2 z-30 flex w-[min(520px,calc(100%-1.5rem))] -translate-x-1/2 justify-between gap-0.5 p-1.5">
        {NAV.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end className={({ isActive }) => cx('flex min-w-0 flex-1 text-[8.5px] font-semibold no-underline sm:text-[10px]', isActive ? '' : 'text-muted')}>
            {({ isActive }) => <span className={cx('flex w-full flex-col items-center gap-1 py-1.5', isActive && 'orange cut')}><Icon size={17} className={isActive ? '' : 'text-ink'} /><span className="max-w-full truncate uppercase">{label}</span></span>}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
