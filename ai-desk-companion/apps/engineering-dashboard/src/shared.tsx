import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw, Square } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import type { Snapshot } from '@desk/shared-types';
import { api, useKeyPrefs, useRobotControls, useSim, type Action } from '@desk/simulation-client';
import { act, Button, cx, Loading, notifyError, Tabs } from '@desk/ui';
import { RobotScene, type SceneOptions, type SceneProps, type View } from '@desk/ui/scene';

export const post = (path: string, body?: unknown, ok?: string) => act(api(path, 'POST', body), ok);
export const configure = (changes: Record<string, number | boolean | string>) => post('/simulation/config', { changes });

export function WithState({ children }: { children: (s: Snapshot) => ReactNode }) {
  const s = useSim((x) => x.state);
  return s ? <>{children(s)}</> : <Loading label="Waiting for simulator state" />;
}

export const GESTURES: [string, string][] = [['neutral', 'Neutral'], ['wave_left', 'Wave left'], ['wave_right', 'Wave right'], ['wave_both', 'Wave both'], ['point', 'Point'], ['point_left', 'Point left'], ['point_right', 'Point right'], ['reach', 'Reach'], ['nudge', 'Nudge'], ['open_hands', 'Open hands'], ['close_hands', 'Close hands']];
export function GestureButtons() {
  const running = useSim((s) => s.state?.gesture);
  return <div className="flex flex-wrap gap-1.5">{GESTURES.map(([id, label]) => <Button key={id} variant={running === id ? 'primary' : 'secondary'} onClick={() => post(`/gestures/${id}`)}>{label}</Button>)}</div>;
}

/** Says why the robot is not responding and offers the one-click way out. */
function WhyStopped() {
  const reason = useSim((s) => {
    const x = s.state;
    if (!x) return '';
    if (x.simulation.estop) return 'estop';
    if (x.simulation.paused) return 'paused';
    if (!x.robot.docked) return 'undocked';
    if (x.link.fault) return 'link';
    if (x.batteries.body.charge <= 0) return 'battery';
    return x.robot.blocked ? 'blocked' : '';
  });
  if (!reason) return null;
  const [text, label, fix] = ({
    estop: ['Emergency stop is latched.', 'Release', () => post('/control/estop/release')],
    paused: ['Simulation is paused.', 'Resume', () => post('/simulation/pause', { paused: false })],
    undocked: ['Head is detached, so the body is inert.', 'Dock head', () => post('/device', { docked: true })],
    link: ['Head–body heartbeat is interrupted.', 'Restore link', () => post('/link', { fault: false })],
    battery: ['Body battery is empty.', 'Plug in', () => post('/device', { body_charging: true, body_charge: 50 })],
    blocked: ['Something is in the way. Turn or reverse.', 'Reset position', () => post('/control/reset-position')],
  } as Record<string, [string, string, () => void]>)[reason];
  return <div role="status" className="absolute top-14 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-surface/95 py-1.5 pr-1.5 pl-3 text-xs shadow-lg"><span className="whitespace-nowrap">{text}</span><Button variant="primary" onClick={fix}>{label}</Button></div>;
}

/** Viewport with focus-scoped keyboard control and an on-screen pad. */
export function Viewport({ options, className, pad = true, ...scene }: SceneProps & { options?: SceneOptions; className?: string; pad?: boolean }) {
  const onError = useCallback((e: unknown) => notifyError(e), []);
  const { handlers, press, release, active } = useRobotControls(onError);
  const [focused, setFocused] = useState(false);
  const [camera, setCamera] = useState<'third' | 'first'>('third');
  const [view, setView] = useState<View>('iso');
  const [nonce, setNonce] = useState(0);
  const enabled = useKeyPrefs((s) => s.enabled);
  const blocked = useSim((s) => s.state?.robot.blocked);
  const hold = (a: Action, icon: ReactNode, label: string) => (
    <button type="button" aria-label={label} title={label} className={cx('grid size-9 touch-none place-items-center rounded-lg border border-line', active.includes(a) ? 'bg-accent text-accent-ink' : 'bg-surface/90 text-ink')}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press(a); }} onPointerUp={() => release(a)} onPointerCancel={() => release(a)}
      onKeyDown={(e) => e.key === 'Enter' && press(a)} onKeyUp={(e) => e.key === 'Enter' && release(a)}>{icon}</button>
  );
  return (
    <div data-testid="viewport" tabIndex={0} aria-label="Simulator viewport. Focus to use keyboard controls." {...handlers}
      onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); handlers.onBlur(); }} onPointerDown={(e) => { if (e.target instanceof HTMLCanvasElement) e.currentTarget.focus(); }}
      className={cx('relative overflow-hidden rounded-xl border', focused ? 'border-accent' : 'border-line', className)}>
      <RobotScene {...scene} options={{ ...options, camera, view, viewNonce: nonce }} />
      <WhyStopped />
      <div className="absolute top-2 left-2 flex flex-wrap gap-1.5">
        <Tabs tabs={[['third', 'Third person'], ['first', 'First person']]} value={camera} onChange={setCamera} />
        {camera === 'third' && <Tabs tabs={[['iso', 'Iso'], ['front', 'Front'], ['side', 'Side'], ['top', 'Top']]} value={view} onChange={setView} />}
        <Button aria-label="Reset camera" onClick={() => { setView('iso'); setCamera('third'); setNonce((n) => n + 1); }}><RotateCcw size={14} /></Button>
      </div>
      <div className="pointer-events-none absolute right-2 bottom-2 max-w-[60%] rounded-md bg-bg/80 px-2 py-1 text-right text-[11px] text-muted">
        {blocked && <div className="text-warn">Blocked by {blocked}</div>}
        {!enabled ? 'Keyboard control disabled' : focused ? 'Keyboard active · layout and bindings under Robot control → Key mapping' : 'Click the view to enable keyboard control'}
        <div>Walking and grasping are simulated. The physical prototype has rigid legs and no wheels.</div>
      </div>
      {pad && (
        <div className="absolute bottom-2 left-2 grid grid-cols-3 gap-1">
          <span />{hold('forward', <ArrowUp size={16} />, 'Move forward')}<span />
          {hold('left', <ArrowLeft size={16} />, 'Rotate left')}
          <button type="button" aria-label="Stop motion" onClick={() => press('stop')} className="grid size-9 place-items-center rounded-lg border border-line bg-surface/90 text-ink"><Square size={13} /></button>
          {hold('right', <ArrowRight size={16} />, 'Rotate right')}
          <span />{hold('back', <ArrowDown size={16} />, 'Move backward')}<span />
        </div>
      )}
    </div>
  );
}
