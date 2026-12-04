import { Hand, PackageOpen } from 'lucide-react';
import { api, useSim } from '@desk/simulation-client';
import { act, Button } from './components';

/** Pick-up and put-down buttons shared by both apps. */
export function GrabControls() {
  const names = useSim((s) => (s.state ? JSON.stringify(s.state.objects.filter((o) => s.state!.graspable.includes(o.id)).map((o) => [o.id, o.name])) : '[]'));
  const holding = useSim((s) => s.state?.holding?.id);
  const task = useSim((s) => (s.state?.task ? `${s.state.task.action} ${s.state.task.object}: ${s.state.task.stage}` : ''));
  const enabled = useSim((s) => s.state?.simulation.config.extended_mobility !== false);
  const list = JSON.parse(names) as [string, string][];
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {list.map(([id, name]) => <Button key={id} disabled={!enabled || !!holding || !!task} onClick={() => void act(api(`/objects/${id}/grab`, 'POST'))}><Hand size={13} />{name}</Button>)}
        <Button variant="primary" disabled={!holding || !!task} onClick={() => void act(api('/manipulation/place', 'POST', {}))}><PackageOpen size={14} />Put down</Button>
      </div>
      <p className="label mb-0" aria-live="polite">{task ? `Working: ${task}` : holding ? `Holding: ${list.find((o) => o[0] === holding)?.[1] ?? holding}` : enabled ? 'Only small objects fit the 22.6 mm gripper.' : 'Extended mobility is off.'} Simulation only: the physical legs are rigid.</p>
    </div>
  );
}
