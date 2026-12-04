import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sendDrive, useSim } from './store';
import { api } from './api';

export const ACTIONS = {
  forward: 'Move forward', back: 'Move backward', left: 'Rotate left', right: 'Rotate right',
  headLeft: 'Head left', headRight: 'Head right', reset: 'Reset position', estop: 'Emergency stop',
  waveLeft: 'Wave left arm', waveRight: 'Wave right arm', waveBoth: 'Wave both', point: 'Point', nudge: 'Nudge',
  openHands: 'Open grippers', closeHands: 'Close grippers', stop: 'Stop motion',
  pointLeft: 'Point left', pointRight: 'Point right', openLeft: 'Open left gripper', closeLeft: 'Close left gripper',
  openRight: 'Open right gripper', closeRight: 'Close right gripper', pause: 'Pause / resume', grab: 'Pick up nearest object', putDown: 'Put object down',
} as const;
export type Action = keyof typeof ACTIONS;
export const DEFAULT_KEYS: Record<Action, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', headLeft: 'KeyQ', headRight: 'KeyE', reset: 'KeyR',
  estop: 'Space', waveLeft: 'Digit1', waveRight: 'Digit2', waveBoth: 'Digit3', point: 'Digit4', nudge: 'Digit5',
  openHands: 'Digit6', closeHands: 'Digit7', stop: 'Escape',
  pointLeft: 'KeyJ', pointRight: 'KeyL', openLeft: 'KeyX', closeLeft: 'KeyZ', openRight: 'KeyV', closeRight: 'KeyC', pause: 'KeyP', grab: 'KeyG', putDown: 'KeyH',
};
/** Layout from the project context document: Q/E rotate, 3/4 point, 5 nudge, Z/X C/V grippers, Space pause. */
export const CONTEXT_KEYS: Record<Action, string> = {
  ...DEFAULT_KEYS, left: 'KeyQ', right: 'KeyE', headLeft: 'KeyA', headRight: 'KeyD', pointLeft: 'Digit3', pointRight: 'Digit4',
  waveBoth: 'KeyB', point: 'KeyO', pause: 'Space', estop: 'KeyK',
};
const GESTURE_FOR: Partial<Record<Action, string>> = {
  waveLeft: 'wave_left', waveRight: 'wave_right', waveBoth: 'wave_both', point: 'point', nudge: 'nudge',
  openHands: 'open_hands', closeHands: 'close_hands', pointLeft: 'point_left', pointRight: 'point_right',
};
const INTENT_FOR: Partial<Record<Action, string>> = {
  openLeft: 'OPEN_LEFT_GRIPPER', closeLeft: 'CLOSE_LEFT_GRIPPER', openRight: 'OPEN_RIGHT_GRIPPER', closeRight: 'CLOSE_RIGHT_GRIPPER',
};
let commandSeq = 0;
export const sendIntent = (intent: string) =>
  api('/body/command', 'POST', { id: `ui-${Date.now()}-${++commandSeq}`, intent, issued_at: useSim.getState().state?.simulation.time });

interface KeyPrefs {
  enabled: boolean; speed: number; sensitivity: number; keys: Record<Action, string>;
  set: (patch: Partial<Omit<KeyPrefs, 'set' | 'bind'>>) => void;
  bind: (action: Action, code: string) => void;
}
export const useKeyPrefs = create<KeyPrefs>()(
  persist(
    (set) => ({
      enabled: true, speed: 0.8, sensitivity: 0.7, keys: DEFAULT_KEYS,
      set: (patch) => set(patch),
      bind: (action, code) =>
        set((s) => {
          const keys = { ...s.keys };
          const other = (Object.keys(keys) as Action[]).find((a) => keys[a] === code);
          if (other) keys[other] = keys[action]; // swap so every key keeps one meaning
          keys[action] = code;
          return { keys };
        }),
    }),
    {
      name: 'desk-keys',
      // Saved layouts from before new actions existed still get a key for each of them.
      merge: (saved, current) => {
        const s = (saved ?? {}) as Partial<KeyPrefs>;
        return { ...current, ...s, keys: { ...current.keys, ...s.keys } };
      },
    },
  ),
);

export function driveFor(held: Set<Action>, speed: number, sensitivity: number) {
  const axis = (plus: Action, minus: Action) => Number(held.has(plus)) - Number(held.has(minus));
  return { linear: axis('forward', 'back') * speed, angular: axis('left', 'right') * sensitivity };
}

/** Hold-to-move controller shared by keyboard and on-screen pad. Resends while held (server has a dead-man timer). */
export function useRobotControls(onError: (e: unknown) => void) {
  const prefs = useKeyPrefs();
  const held = useRef(new Set<Action>());
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const [active, setActive] = useState<Action[]>([]);
  const call = useCallback((path: string, body?: unknown) => api(path, 'POST', body).catch(onError), [onError]);

  const tick = useCallback(() => {
    const { speed, sensitivity } = useKeyPrefs.getState();
    const d = driveFor(held.current, speed, sensitivity);
    sendDrive(d.linear, d.angular);
    const turn = Number(held.current.has('headLeft')) - Number(held.current.has('headRight'));
    const yaw = useSim.getState().state?.robot.head_yaw;
    if (turn && yaw !== undefined) void call('/control/head', { yaw: Math.max(-60, Math.min(60, Math.round(yaw + turn * 14 * sensitivity))) });
  }, [call]);

  const release = useCallback((action?: Action) => {
    if (action) held.current.delete(action);
    else held.current.clear();
    setActive([...held.current]);
    if (timer.current !== undefined) {
      tick();
      if (!held.current.size) {
        clearInterval(timer.current);
        timer.current = undefined;
      }
    }
  }, [tick]);

  const press = useCallback((action: Action) => {
    if (['forward', 'back', 'left', 'right', 'headLeft', 'headRight'].includes(action)) {
      if (held.current.has(action)) return;
      held.current.add(action);
      setActive([...held.current]);
      tick();
      timer.current ??= setInterval(tick, 100);
    } else if (action === 'estop') { release(); void call('/control/estop'); }
    else if (action === 'stop') { release(); void call('/control/stop'); }
    else if (action === 'reset') void call('/control/reset-position');
    else if (action === 'pause') void call('/simulation/pause', { paused: !useSim.getState().state?.simulation.paused });
    else if (action === 'putDown') void call('/manipulation/place', {});
    else if (action === 'grab') {
      const s = useSim.getState().state;
      const near = s?.objects.filter((o) => s.graspable.includes(o.id))
        .sort((a, b) => Math.hypot(a.x - s.robot.position.x, a.z - s.robot.position.z) - Math.hypot(b.x - s.robot.position.x, b.z - s.robot.position.z))[0];
      if (near) void call(`/objects/${near.id}/grab`);
    }
    else if (INTENT_FOR[action]) void sendIntent(INTENT_FOR[action]!).catch(onError);
    else void call(`/gestures/${GESTURE_FOR[action]}`);
  }, [call, onError, release, tick]);

  useEffect(() => {
    const blur = () => release();
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('blur', blur); release(); };
  }, [release]);

  const find = (code: string) => (Object.keys(prefs.keys) as Action[]).find((a) => prefs.keys[a] === code);
  /** Attach to a focusable control region only, so typing elsewhere is never intercepted. */
  const handlers = {
    onKeyDown: (e: KeyboardEvent) => {
      if (!prefs.enabled || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      const a = find(e.code);
      if (!a) return;
      e.preventDefault();
      if (!e.repeat) press(a);
    },
    onKeyUp: (e: KeyboardEvent) => { const a = find(e.code); if (a) release(a); },
    onBlur: () => release(),
  };
  return { handlers, press, release, active };
}
