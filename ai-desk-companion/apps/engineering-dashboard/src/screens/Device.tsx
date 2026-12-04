import { useResource, useSim } from '@desk/simulation-client';
import { Card, Query, SimBadge, Slider, Stat, Status, Toggle } from '@desk/ui';
import { post, WithState } from '../shared';

type Info = { head: Record<string, string | number>; body: Record<string, string | number> };

export default function Device() {
  const info = useResource<Info>('device', '/device');
  const sensors = useSim((s) => s.sensors);
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <WithState>{(s) => (
        <>
          <Card title="Docking" actions={<Status tone={s.robot.docked ? 'ok' : 'warn'}>{s.robot.docked ? 'Docked' : 'Standalone head'}</Status>}>
            <Toggle label="Head docked to body" hint="When detached, the body rejects all motion" checked={s.robot.docked} onChange={(docked) => post('/device', { docked })} />
          </Card>
          <Card title="Power" actions={<SimBadge />}>
            {(['head', 'body'] as const).map((p) => (
              <div key={p} className="mb-4 space-y-2">
                <div className="grid grid-cols-4 gap-2"><Stat label={`${p} battery`} value={s.batteries[p].charge.toFixed(1)} unit="%" /><Stat label="voltage" value={s.batteries[p].voltage.toFixed(2)} unit="V" /><Stat label="current" value={s.batteries[p].current.toFixed(2)} unit="A" /><Stat label="remaining" value={s.batteries[p].runtime_min} unit="min" /></div>
                <Slider label="Set charge level" value={Math.round(s.batteries[p].charge)} min={0} max={100} unit="%" onCommit={(v) => post('/device', { [`${p}_charge`]: v })} />
                <Toggle label={`${p} charger connected`} checked={s.batteries[p].charging} onChange={(v) => post('/device', { [`${p}_charging`]: v })} />
              </div>
            ))}
          </Card>
        </>
      )}</WithState>
      <Query q={info}>{(d) => <>{(['head', 'body'] as const).map((part) => (
        <Card key={part} title={`${part === 'head' ? 'Head' : 'Body'} configuration and firmware`} actions={<SimBadge />}>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">{Object.entries(d[part]).map(([k, v]) => [<dt key={k} className="label capitalize">{k.replace(/_/g, ' ')}</dt>, <dd key={`${k}v`} className="m-0">{v}</dd>])}</dl>
        </Card>
      ))}</>}</Query>
      <Card title="Sensors" className="lg:col-span-2">
        <div className="grid gap-x-6 md:grid-cols-3">{sensors.map((c) => <Toggle key={c.id} label={c.label} checked={c.enabled} onChange={(enabled) => post(`/sensors/${c.id}`, { enabled })} />)}</div>
      </Card>
    </div>
  );
}
