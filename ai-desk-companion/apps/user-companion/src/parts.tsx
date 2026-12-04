import { Play, Square, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Focus, Task, WorkContext } from '@desk/shared-types';
import { api, useResource, useSim } from '@desk/simulation-client';
import { act, Button, Card, cx, Empty, Meter, Query } from '@desk/ui';
import { activeFocus, localDate, post, remainingSeconds, useNow } from './lib';

export function TaskList({ filter = () => true, limit, projectId, add, dueDefault }: { filter?: (t: Task) => boolean; limit?: number; projectId?: number; add?: boolean; dueDefault?: string }) {
  const q = useResource<Task[]>('tasks');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(dueDefault ?? '');
  const save = (t: Task, patch: Partial<Task>) => act(api(`/tasks/${t.id}`, 'PUT', { title: t.title, ...patch }));
  return (
    <div>
      {add && (
        <form className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void act(api('/tasks', 'POST', { title: title.trim(), due_date: due || null, project_id: projectId ?? null })).then((r) => r && setTitle('')); }}>
          <input aria-label="New task" className="field !w-auto min-w-40 flex-1" placeholder="Add a task" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <input aria-label="Due date" type="date" className="field !w-auto" value={due} onChange={(e) => setDue(e.target.value)} />
          <Button type="submit" variant="primary" disabled={!title.trim()}>Add</Button>
        </form>
      )}
      <Query q={q}>{(all) => {
        const list = all.filter(filter).sort((a, b) => Number(a.completed) - Number(b.completed) || (a.due_date ?? '9').localeCompare(b.due_date ?? '9')).slice(0, limit);
        if (!list.length) return <Empty title="No tasks here" />;
        return (
          <ul className="m-0 list-none p-0">
            {list.map((t) => (
              <li key={t.id} className="flex items-center gap-2.5 border-t border-line py-2 first:border-0">
                <input type="checkbox" aria-label={`Complete ${t.title}`} className="size-4 accent-accent" checked={t.completed} onChange={(e) => void save(t, { completed: e.target.checked })} />
                <span className={cx('min-w-0 flex-1 break-words', t.completed && 'text-muted line-through')}>{t.title}</span>
                {t.due_date && <span className={cx('label', !t.completed && t.due_date < localDate() && '!text-bad')}>{t.due_date}</span>}
                <Button variant="ghost" aria-label={`Delete ${t.title}`} onClick={() => void act(api(`/tasks/${t.id}`, 'DELETE'))}><Trash2 size={13} /></Button>
              </li>
            ))}
          </ul>
        );
      }}</Query>
    </div>
  );
}

export function FocusCard() {
  const q = useResource<Focus[]>('focus');
  const [minutes, setMinutes] = useState(25);
  const [label, setLabel] = useState('');
  const now = useNow();
  const active = activeFocus(q.data);
  const left = active ? remainingSeconds(active, now) : minutes * 60;
  const today = q.data?.filter((f) => f.completed && localDate(new Date(f.started_at)) === localDate()) ?? [];
  return (
    <Card title="Focus timer" actions={<span className="label">{today.length} done today · {today.reduce((a, f) => a + f.minutes, 0)} min</span>}>
      <div className="py-2 text-center font-mono text-5xl tracking-tight" role="timer">{String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}</div>
      {active ? (
        <div className="space-y-3 text-center"><div>{active.label}</div><Meter label="Focus progress" value={1 - left / (active.minutes * 60)} /><Button onClick={() => void post(`/focus/${active.id}/end`, { completed: false })}><Square size={14} />End early</Button></div>
      ) : (
        <div className="flex flex-wrap justify-center gap-2">
          {[15, 25, 50].map((m) => <Button key={m} variant={m === minutes ? 'primary' : 'secondary'} onClick={() => setMinutes(m)}>{m} min</Button>)}
          <input aria-label="Session label" className="field !w-44" placeholder="What are you working on?" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button variant="primary" onClick={() => void post('/focus', { minutes, label: label.trim() || 'Focus' })}><Play size={14} />Start</Button>
        </div>
      )}
    </Card>
  );
}

export function CheckIns() {
  const a = useSim((s) => s.state?.awareness);
  const open = a?.checkins.filter((c) => c.open) ?? [];
  const latest = open[open.length - 1];
  if (!a) return null;
  const answer = async (action: 'dismiss' | 'break') => { for (const c of open) await post(`/awareness/checkins/${c.id}`, { action }); };
  return (
    <Card title="Your session" actions={<span className="label">{a.face_detected ? 'At your desk' : 'Not in view'} · virtual</span>}>
      <p className="m-0 text-base">{Math.round(a.desk_minutes)} min since your last break</p>
      {latest && <div role="alert" className="mt-3 rounded-lg bg-raised p-3"><p className="mt-0">{latest.message}</p><div className="flex gap-2"><Button variant="primary" onClick={() => void answer('break')}>I'm taking a break</Button><Button onClick={() => void answer('dismiss')}>Dismiss</Button></div></div>}
    </Card>
  );
}

export function TodayContext() {
  const q = useResource<WorkContext[]>('context');
  const [text, setText] = useState('');
  return (
    <Card title="What you're working on">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void act(api('/context', 'POST', { text: text.trim() })).then((r) => r && setText('')); }}>
        <input aria-label="Work context" className="field" placeholder="Your companion will remember this today" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={!text.trim()}>Remember</Button>
      </form>
      <Query q={q} empty={<Empty title="Nothing remembered yet" />}>{(l) => <ul className="m-0 mt-2 list-none p-0">{l.slice(0, 8).map((c) => <li key={c.id} className="flex items-center gap-2 border-t border-line py-1.5"><span className="flex-1">{c.text}</span><span className="label">{new Date(c.created_at).toLocaleDateString()}</span><Button variant="ghost" aria-label={`Forget ${c.text}`} onClick={() => void act(api(`/context/${c.id}`, 'DELETE'))}><Trash2 size={13} /></Button></li>)}</ul>}</Query>
    </Card>
  );
}

export function DeskMemory() {
  const memory = useSim((s) => s.state?.memory) ?? [];
  const [answer, setAnswer] = useState('');
  return (
    <Card title="Show me where" actions={<span className="label">remembered only while the camera is on</span>}>
      {memory.length ? <div className="flex flex-wrap gap-2">{memory.map((o) => <Button key={o.id} onClick={() => void act(api<{ summary: string }>(`/objects/${o.id}/locate`, 'POST')).then((r) => r && setAnswer(r.summary))}>{o.name}</Button>)}</div> : <Empty title="Nothing seen yet" />}
      {answer && <p className="mb-0" aria-live="polite">{answer}</p>}
    </Card>
  );
}

export function DayRecap() {
  const [text, setText] = useState('');
  return (
    <Card title="Desk journal" actions={<Button onClick={() => void act(api<{ summary: string }>('/recap')).then((r) => r && setText(r.summary))}>Recap my day</Button>}>
      <p className="m-0">{text || 'A private summary of what you worked on, focus time, tasks and breaks.'}</p>
    </Card>
  );
}
