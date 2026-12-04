import { useEffect, useRef, useState } from 'react';
import type { Focus, Preferences, Reminder } from '@desk/shared-types';
import { api, useResource, useSim } from '@desk/simulation-client';
import { act, notify } from '@desk/ui';

export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const localMinute = (d = new Date()) => `${localDate(d)}T${d.toTimeString().slice(0, 5)}`;
export const post = (path: string, body?: unknown, ok?: string) => act(api(path, 'POST', body), ok);

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export const remainingSeconds = (f: Focus, now: number) => Math.max(0, Math.round(f.minutes * 60 - (now - Date.parse(f.started_at)) / 1000));
export const activeFocus = (list: Focus[] | undefined) => list?.find((f) => !f.ended_at);

/** In-app alerts for due reminders and finished focus timers (only while the app is open). */
export function useReminderAlerts() {
  const reminders = useResource<Reminder[]>('reminders');
  const focus = useResource<Focus[]>('focus');
  const prefs = useResource<Preferences>('preferences');
  const now = useNow();
  const seen = useRef(new Set<string>());
  const checkin = useSim((s) => s.state?.awareness.checkins.filter((c) => c.open).pop());
  useEffect(() => {
    if (checkin && prefs.data?.notifications && !seen.current.has(`c${checkin.id}-${checkin.sim_time}`)) {
      seen.current.add(`c${checkin.id}-${checkin.sim_time}`);
      notify(checkin.message, 'warn');
    }
  }, [checkin, prefs.data]);
  useEffect(() => {
    const f = activeFocus(focus.data);
    if (f && remainingSeconds(f, now) === 0 && !seen.current.has(`f${f.id}`)) {
      seen.current.add(`f${f.id}`);
      void post(`/focus/${f.id}/end`, { completed: true });
      if (prefs.data?.notifications) notify(`Focus session "${f.label}" complete`, 'ok');
    }
    if (!prefs.data?.notifications) return;
    for (const r of reminders.data ?? []) {
      if (!r.done && r.at <= localMinute(new Date(now)) && !seen.current.has(`r${r.id}`)) {
        seen.current.add(`r${r.id}`);
        notify(`Reminder: ${r.title}`, 'warn');
      }
    }
  }, [now, focus.data, reminders.data, prefs.data]);
}
