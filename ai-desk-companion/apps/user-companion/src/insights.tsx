import type { Focus, Reminder, Task } from '@desk/shared-types';
import { useResource } from '@desk/simulation-client';
import { Card, cx, Empty, TimeChart } from '@desk/ui';
import { localDate } from './lib';

const daysFrom = (start: Date, n: number) => Array.from({ length: n }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12));

export function DayStrip({ day, onPick }: { day: string; onPick: (d: string) => void }) {
  const monday = new Date(`${day}T12:00`);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return (
    <div className="grid grid-cols-7 gap-1.5" aria-label="Week">
      {daysFrom(monday, 7).map((d) => { const key = localDate(d); return (
        <button key={key} type="button" aria-label={`Show ${key}`} onClick={() => onPick(key)} className={cx('flex flex-col items-center gap-0.5 rounded-full border py-2.5 text-[11px]', key === day ? 'orange border-transparent' : 'panel !rounded-full text-ink')}>
          <span className="opacity-70">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span><span className="serif text-base">{d.getDate()}</span>
        </button>
      ); })}
    </div>
  );
}

export function Timeline({ day }: { day: string }) {
  const tasks = useResource<Task[]>('tasks');
  const reminders = useResource<Reminder[]>('reminders');
  const items = [
    ...(reminders.data ?? []).filter((r) => r.at.startsWith(day)).map((r) => ({ key: `r${r.id}`, time: r.at.slice(11), title: r.title, tag: 'Reminder', done: r.done })),
    ...(tasks.data ?? []).filter((t) => t.due_date === day).map((t) => ({ key: `t${t.id}`, time: 'Any', title: t.title, tag: 'Task', done: t.completed })),
  ].sort((a, b) => a.time.localeCompare(b.time));
  if (!items.length) return <div className="panel"><Empty title="Nothing planned for this day" hint="Add a task or reminder below." /></div>;
  const first = items.findIndex((i) => !i.done);
  return (
    <ol className="m-0 list-none space-y-2.5 p-0">{items.map((i, n) => (
      <li key={i.key} className={cx('rise grid grid-cols-[3.2rem_1fr] overflow-hidden rounded-2xl', n === first ? 'orange' : 'panel')}>
        <span className="serif grid place-items-center border-r border-current/15 text-xs">{i.time}</span>
        <span className="p-3"><span className={cx('block font-semibold', i.done && 'line-through opacity-60')}>{i.title}</span><span className="mt-1.5 inline-block rounded-full border border-current/25 px-2.5 py-0.5 text-[10px] uppercase">{i.done ? 'Done' : i.tag}</span></span>
      </li>
    ))}</ol>
  );
}

export function FocusStats() {
  const q = useResource<Focus[]>('focus');
  const start = new Date();
  start.setDate(start.getDate() - 6);
  const week = daysFrom(start, 7).map((d) => ({ label: d.toLocaleDateString(undefined, { weekday: 'short' }), minutes: (q.data ?? []).filter((f) => f.completed && localDate(new Date(f.started_at)) === localDate(d)).reduce((a, f) => a + f.minutes, 0) }));
  const total = week.reduce((a, d) => a + d.minutes, 0);
  const max = Math.max(60, ...week.map((d) => d.minutes));
  let running = 0;
  return (
    <Card title="Focus statistics" actions={<span className="label">last 7 days · {(total / 60).toFixed(1)} h</span>}>
      <div className="flex h-44 items-stretch justify-between gap-2" role="img" aria-label={`Focus minutes per day: ${week.map((d) => `${d.label} ${d.minutes}`).join(', ')}`}>
        {week.map((d, i) => (
          <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
            <div className="relative w-full max-w-8 flex-1 overflow-hidden rounded-full bg-raised"><div className="orange absolute inset-x-0 bottom-0 rounded-full transition-all duration-700" style={{ height: `${(d.minutes / max) * 100}%` }} /></div>
            <span className="label !text-[10px]">{d.label}</span><span className="serif text-[11px]">{d.minutes}m</span>
          </div>
        ))}
      </div>
      {total > 0 ? <div className="mt-3"><div className="label">Cumulative minutes</div><TimeChart data={week.map((d, t) => ({ t, value: (running += d.minutes) }))} series={[{ key: 'value', label: 'Minutes' }]} unit="min" xUnit="d" height={110} /></div> : <p className="label mb-0">Finish a focus session to start your chart.</p>}
    </Card>
  );
}
