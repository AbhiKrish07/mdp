import { Download } from 'lucide-react';
import { useState } from 'react';
import type { SimEvent } from '@desk/shared-types';
import { useResource, useSim } from '@desk/simulation-client';
import { Card, Empty, Query, Select, Stat, Status } from '@desk/ui';

export default function Logs() {
  const [severity, setSeverity] = useState('');
  const [type, setType] = useState('');
  const latest = useSim((s) => s.events[0]?.id);
  const connection = useSim((s) => s.connection);
  const q = useResource<SimEvent[]>('events', `/events?limit_=400${severity ? `&severity=${severity}` : ''}${type ? `&type=${type}` : ''}`, 1500);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40"><Select label="Severity" value={severity} options={[['', 'All'], 'info', 'warning', 'error']} onChange={setSeverity} /></div>
        <div className="w-52"><Select label="Category" value={type} options={[['', 'All'], ['command', 'Command history'], 'gesture', 'collision', 'fault', 'safety', 'rejected', 'ai', 'ai.tool', 'privacy', 'power', 'connection', 'simulation']} onChange={setType} /></div>
        <a className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-ink no-underline" href="/api/events/export" download><Download size={14} />Download log</a>
        <Stat label="Latest event" value={latest ?? '—'} /><Status tone={connection === 'open' ? 'ok' : 'bad'}>Event stream {connection}</Status>
      </div>
      <Card title="System events">
        <Query q={q} empty={<Empty title="No matching events" />}>{(rows) => (
          <table className="w-full text-left text-xs"><thead className="text-muted"><tr><th className="w-44">Time</th><th className="w-20">Sim t</th><th className="w-24">Severity</th><th className="w-28">Type</th><th>Message</th></tr></thead>
            <tbody>{rows.map((e) => <tr key={e.id} className="border-t border-line"><td className="py-1 font-mono">{e.timestamp.replace('T', ' ').slice(0, 19)}</td><td className="font-mono">{e.sim_time}</td><td><Status tone={e.severity === 'error' ? 'bad' : e.severity === 'warning' ? 'warn' : 'muted'}>{e.severity}</Status></td><td>{e.type}</td><td>{e.message}</td></tr>)}</tbody></table>
        )}</Query>
      </Card>
    </div>
  );
}
