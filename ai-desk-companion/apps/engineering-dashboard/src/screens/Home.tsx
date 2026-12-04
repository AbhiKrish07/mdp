import { useSim } from '@desk/simulation-client';
import { Card, Empty, GrabControls, SimBadge, Stat, Status } from '@desk/ui';
import { GestureButtons, Viewport, WithState } from '../shared';

export function Home() {
  const sensors = useSim((s) => s.sensors);
  const events = useSim((s) => s.events);
  const latency = useSim((s) => s.latencyMs);
  const connection = useSim((s) => s.connection);
  const v = (id: string) => sensors.find((c) => c.id === id)?.value ?? '—';
  const faults = sensors.filter((c) => c.status === 'fault' || c.status === 'offline');
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Viewport className="h-[58vh] min-h-96" />
        <Card title="Pick up and carry"><GrabControls /></Card>
        <Card title="Quick gestures"><GestureButtons /></Card>
      </div>
      <WithState>{(s) => (
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="Robot status" actions={<Status tone={s.robot.state === 'ready' ? 'ok' : 'bad'}>{s.robot.state}</Status>}>
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Activity" value={<span className="font-sans text-sm">{s.robot.activity}</span>} />
              <Stat label="Head" value={<span className="font-sans text-sm">{s.robot.docked ? 'Docked' : 'Detached'}</span>} />
              <Stat label="Position x, z" value={`${(s.robot.position.x * 100).toFixed(1)}, ${(s.robot.position.z * 100).toFixed(1)}`} unit="cm" />
              <Stat label="Heading" value={s.robot.orientation.toFixed(0)} unit="°" />
            </div>
          </Card>
          <Card title="Sensor summary" actions={<SimBadge />}>
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Front distance" value={v('proximity.front')} unit="cm" />
              <Stat label="Pi temperature" value={v('temperature.pi')} unit="°C" />
              <Stat label="Head battery" value={s.batteries.head.charge.toFixed(1)} unit="%" />
              <Stat label="Body battery" value={s.batteries.body.charge.toFixed(1)} unit="%" />
            </div>
            <div className="mt-3">{faults.length ? <Status tone="bad">{faults.length} sensor fault(s): {faults.map((f) => f.label).join(', ')}</Status> : <Status tone="ok">All sensors nominal</Status>}</div>
          </Card>
          <Card title="Performance" actions={<span className="label">measured on this computer</span>}>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Sim rate" value={v('system.measured.sim_rate')} unit="Hz" />
              <Stat label="API" value={v('system.measured.api_latency')} unit="ms" />
              <Stat label="Socket RTT" value={latency ?? '—'} unit="ms" />
            </div>
            <div className="mt-2"><Status tone={connection === 'open' ? 'ok' : 'bad'}>WebSocket {connection}</Status></div>
          </Card>
          <Card title="Recent events">
            {events.length ? <ul className="m-0 list-none space-y-1.5 p-0">{events.slice(0, 6).map((e) => <li key={e.id} className="text-xs"><Status tone={e.severity === 'error' ? 'bad' : e.severity === 'warning' ? 'warn' : 'muted'}><span className="whitespace-normal">{e.message}</span></Status></li>)}</ul> : <Empty title="No new events" hint="Events appear as you interact." />}
          </Card>
        </div>
      )}</WithState>
    </div>
  );
}
