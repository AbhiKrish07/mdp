import { Download } from 'lucide-react';
import { api, useResource, useSim } from '@desk/simulation-client';
import { act, Card, Query, SimBadge, Slider, Stat, TimeChart } from '@desk/ui';
import { WithState } from '../shared';

interface Row { t: number; x: number; z: number; joints: Record<string, number>; head_charge: number; body_charge: number; head_current: number; body_current: number; cpu: number; pi_temp: number; sim_rate: number }
const link = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-ink no-underline';

export default function Telemetry() {
  const history = useResource<Row[]>('telemetry-history', '/telemetry/history', 1000);
  const settings = useResource<{ interval: number }>('telemetry-settings', '/telemetry/settings');
  const events = useSim((s) => s.events);
  const trails = useSim((s) => s.trails);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <a className={link} href="/api/telemetry/export?format=csv" download><Download size={14} />Export CSV</a>
        <a className={link} href="/api/telemetry/export?format=json" download><Download size={14} />Export JSON</a>
        <div className="w-72">{settings.data && <Slider label="Persisted sample interval" value={settings.data.interval} min={0.2} max={60} step={0.2} unit="s" onCommit={(interval) => void act(api('/telemetry/settings', 'POST', { interval }).then(() => settings.refetch()))} />}</div>
        <SimBadge />
      </div>
      <WithState>{(s) => (
        <Card title="Robot state"><div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Stat label="x" value={(s.robot.position.x * 100).toFixed(1)} unit="cm" /><Stat label="z" value={(s.robot.position.z * 100).toFixed(1)} unit="cm" /><Stat label="heading" value={s.robot.orientation.toFixed(0)} unit="°" />
          <Stat label="head" value={s.batteries.head.voltage.toFixed(2)} unit="V" /><Stat label="body" value={s.batteries.body.voltage.toFixed(2)} unit="V" /><Stat label="head runtime" value={s.batteries.head.runtime_min} unit="min" />
        </div></Card>
      )}</WithState>
      <Query q={history}>{(rows) => {
        const joints = rows.map((r) => ({ t: r.t, ...r.joints }));
        const series = (keys: [string, string][]) => keys.map(([key, label]) => ({ key, label }));
        return (
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Joint history: shoulders and elbows"><TimeChart data={joints} unit="°" series={series([['left_shoulder', 'L shoulder'], ['right_shoulder', 'R shoulder'], ['left_elbow', 'L elbow'], ['right_elbow', 'R elbow']])} /></Card>
            <Card title="Joint history: grippers"><TimeChart data={joints} unit="°" series={series([['left_gripper', 'Left'], ['right_gripper', 'Right']])} /></Card>
            <Card title="Battery charge"><TimeChart data={rows} unit="%" series={series([['head_charge', 'Head'], ['body_charge', 'Body']])} /></Card>
            <Card title="Current draw (negative = charging)"><TimeChart data={rows} unit="A" series={series([['head_current', 'Head'], ['body_current', 'Body']])} /></Card>
            <Card title="Robot position"><TimeChart data={rows} unit="m" series={series([['x', 'x'], ['z', 'z']])} /></Card>
            <Card title="System performance"><TimeChart data={rows} series={series([['cpu', 'CPU % (virtual)'], ['pi_temp', 'Pi °C (virtual)'], ['sim_rate', 'Step rate Hz (host)']])} /></Card>
            <Card title="Sensor history: front distance"><TimeChart data={trails['proximity.front'] ?? []} unit="cm" series={series([['value', 'Distance']])} /></Card>
            <Card title="Event timeline">{events.length ? <ol className="m-0 max-h-44 list-none overflow-auto p-0 font-mono text-[11px]">{events.map((e) => <li key={e.id}><span className="text-muted">t={e.sim_time}s</span> {e.type}: {e.message}</li>)}</ol> : <span className="label">No events since this page connected.</span>}</Card>
          </div>
        );
      }}</Query>
    </div>
  );
}
