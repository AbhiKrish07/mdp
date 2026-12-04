import { useState } from 'react';
import type { Sensor } from '@desk/shared-types';
import { useResource, useSim } from '@desk/simulation-client';
import { Button, Card, Empty, Modal, Query, Select, SimBadge, Slider, Status, Tabs, TimeChart, Toggle } from '@desk/ui';
import { configure, post, WithState } from '../shared';

const GROUPS: [string, string][] = [['imu', 'IMU'], ['proximity', 'Proximity'], ['edge', 'Edge'], ['temperature', 'Temperature'], ['battery', 'Battery'], ['joint', 'Joints'], ['system', 'System']];
const FAULTS = ['none', 'offline', 'stuck', 'spike', 'drift', 'noisy'];
const tone = (s: string) => (s === 'ok' ? 'ok' : s === 'disabled' ? 'muted' : 'bad');
const fmt = (c: Sensor) => (c.value === null ? '—' : c.unit === 'bool' ? (c.value ? 'Yes' : 'No') : c.value.toFixed(2));

function Detail({ sensor }: { sensor: Sensor }) {
  const trail = useSim((s) => s.trails[sensor.id]) ?? [];
  const history = useResource<{ t: number; value: number | null }[]>('sensor-history', `/sensors/${sensor.id}/history`, 2000);
  const set = (body: object) => post(`/sensors/${sensor.id}`, body);
  const joint = sensor.group === 'joint' ? sensor.id.split('.')[1] : null;
  return (
    <div className="space-y-3">
      <div className="label">Live (recent)</div><TimeChart data={trail} series={[{ key: 'value', label: sensor.label }]} unit={sensor.unit} height={120} />
      <div className="label">History (server buffer, up to 600 samples)</div>
      <Query q={history}>{(d) => <TimeChart data={d} series={[{ key: 'value', label: sensor.label }]} unit={sensor.unit} height={120} />}</Query>
      <Toggle label="Sensor enabled" checked={sensor.enabled} onChange={(enabled) => set({ enabled })} />
      <Select label="Fault injection" value={sensor.fault} options={FAULTS} onChange={(fault) => set({ fault })} />
      <Slider label="Noise" value={sensor.noise_scale} min={0} max={20} step={0.5} unit="×" onCommit={(noise_scale) => set({ noise_scale })} />
      <Slider label="Update frequency" value={sensor.rate_hz} min={0.2} max={30} step={0.2} unit="Hz" onCommit={(rate_hz) => set({ rate_hz })} />
      <div className="flex items-center gap-3"><Button onClick={() => post(`/sensors/${sensor.id}/calibrate`, undefined, 'Calibrated')}>Calibrate</Button><span className="label">offset {sensor.offset}</span></div>
      {joint && <div className="flex items-center gap-2"><span className="label">Servo fault:</span>{['none', 'stuck', 'offline'].map((fault) => <Button key={fault} onClick={() => post(`/joints/${joint}/fault`, { fault })}>{fault}</Button>)}</div>}
    </div>
  );
}

export default function Sensors() {
  const sensors = useSim((s) => s.sensors);
  const trails = useSim((s) => s.trails);
  const [group, setGroup] = useState('imu');
  const [open, setOpen] = useState<string | null>(null);
  const shown = sensors.filter((s) => s.group === group);
  const selected = sensors.find((s) => s.id === open);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><Tabs tabs={GROUPS} value={group} onChange={setGroup} /><SimBadge /></div>
      <WithState>{(s) => (
        <Card title="Environment">
          <div className="grid gap-4 md:grid-cols-4">
            <Slider label="Proximity range" value={s.simulation.config.proximity_range_cm as number} min={2} max={100} unit="cm" onCommit={(v) => configure({ proximity_range_cm: v })} />
            <Slider label="Edge warning" value={s.simulation.config.edge_warning_cm as number} min={1} max={30} unit="cm" onCommit={(v) => configure({ edge_warning_cm: v })} />
            <Slider label="Ambient temperature" value={s.simulation.config.ambient_c as number} min={0} max={45} unit="°C" onCommit={(v) => configure({ ambient_c: v })} />
            <Slider label="Heat generation" value={s.simulation.config.heat_scale as number} min={0} max={5} step={0.1} unit="×" onCommit={(v) => configure({ heat_scale: v })} />
          </div>
        </Card>
      )}</WithState>
      {!shown.length ? <Empty title="No sensor data" hint="Waiting for the simulator stream." /> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((c) => (
            <Card key={c.id} title={c.label} actions={<Status tone={tone(c.status)}>{c.status === 'fault' ? `fault: ${c.fault}` : c.status}</Status>}>
              <div className="mb-1 flex items-end justify-between">
                <div className="font-mono text-2xl" data-testid={`sensor-${c.id}`}>{fmt(c)}<span className="label ml-1">{c.unit === 'bool' ? '' : c.unit}</span></div>
                <Button onClick={() => setOpen(c.id)} aria-label={`Configure ${c.label}`}>Inspect</Button>
              </div>
              <TimeChart data={trails[c.id] ?? []} series={[{ key: 'value', label: c.label }]} unit={c.unit} height={90} />
              {!c.simulated && <div className="label">Measured on host</div>}
            </Card>
          ))}
        </div>
      )}
      <Modal title={selected?.label ?? ''} open={!!selected} onClose={() => setOpen(null)}>{selected && <div className="max-h-[75vh] overflow-auto pr-1"><Detail sensor={selected} /></div>}</Modal>
    </div>
  );
}
