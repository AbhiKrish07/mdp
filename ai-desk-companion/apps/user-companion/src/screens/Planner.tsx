import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Reminder, Task } from '@desk/shared-types';
import { api, useResource } from '@desk/simulation-client';
import { act, Button, Card, cx, Empty, Query } from '@desk/ui';
import { localDate } from '../lib';
import { DayStrip, FocusStats, Timeline } from '../insights';
import { FocusCard, TaskList } from '../parts';

function Calendar({ day, onPick, marked }: { day: string; onPick: (d: string) => void; marked: Set<string> }) {
  const [month, setMonth] = useState(() => new Date(`${day.slice(0, 7)}-01T12:00`));
  const offset = (month.getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1, 12));
  return (
    <Card title={month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} actions={<><Button aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={14} /></Button><Button aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={14} /></Button></>}>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <div key={d} className="label">{d}</div>)}
        {Array.from({ length: offset }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const date = localDate(new Date(month.getFullYear(), month.getMonth(), i + 1));
          return <button key={date} aria-label={date} aria-pressed={date === day} onClick={() => onPick(date)} className={cx('relative aspect-square max-h-11 w-full rounded-lg border text-xs', date === day ? 'border-accent bg-accent text-accent-ink' : date === localDate() ? 'border-accent bg-transparent text-ink' : 'border-transparent bg-transparent text-ink hover:bg-raised')}>{i + 1}{marked.has(date) && <span className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-current" />}</button>;
        })}
      </div>
    </Card>
  );
}

export default function Planner() {
  const [day, setDay] = useState(localDate());
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('09:00');
  const tasks = useResource<Task[]>('tasks');
  const reminders = useResource<Reminder[]>('reminders');
  const marked = new Set([...(tasks.data ?? []).filter((t) => t.due_date && !t.completed).map((t) => t.due_date!), ...(reminders.data ?? []).filter((r) => !r.done).map((r) => r.at.slice(0, 10))]);
  return (
    <div className="grid gap-4 pb-4 lg:grid-cols-2">
      <div className="space-y-4"><DayStrip day={day} onPick={setDay} /><Timeline day={day} /><FocusCard /><FocusStats /></div>
      <div className="space-y-4"><Calendar day={day} onPick={setDay} marked={marked} />
        <Card title={`Agenda · ${new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}`}><TaskList key={day} add dueDefault={day} filter={(t) => t.due_date === day} /></Card>
        <Card title="Reminders">
          <form className="mb-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (title.trim() && time) void act(api('/reminders', 'POST', { title: title.trim(), at: `${day}T${time}` })).then((r) => r && setTitle('')); }}>
            <input aria-label="Reminder" className="field !w-auto min-w-36 flex-1" placeholder="Remind me to…" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
            <input aria-label="Reminder time" type="time" className="field !w-auto" value={time} onChange={(e) => setTime(e.target.value)} />
            <Button type="submit" disabled={!title.trim()}>Add</Button>
          </form>
          <Query q={reminders}>{(all) => {
            const list = all.filter((r) => r.at.startsWith(day)).sort((a, b) => a.at.localeCompare(b.at));
            return list.length ? <>{list.map((r) => <div key={r.id} className="flex items-center gap-2 border-t border-line py-2"><input type="checkbox" aria-label={`Done ${r.title}`} checked={r.done} onChange={(e) => void act(api(`/reminders/${r.id}`, 'PUT', { title: r.title, at: r.at, done: e.target.checked }))} /><span className="font-mono text-xs">{r.at.slice(11)}</span><span className={cx('flex-1', r.done && 'text-muted line-through')}>{r.title}</span><Button variant="ghost" aria-label={`Delete ${r.title}`} onClick={() => void act(api(`/reminders/${r.id}`, 'DELETE'))}><Trash2 size={13} /></Button></div>)}</> : <Empty title="No reminders for this day" />;
          }}</Query>
        </Card>
      </div>
    </div>
  );
}
