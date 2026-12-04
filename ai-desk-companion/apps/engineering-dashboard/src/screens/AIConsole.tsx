import type { AIRequest, AISettings } from '@desk/shared-types';
import { api, useResource } from '@desk/simulation-client';
import { act, Card, Chat, Query, Select, Status } from '@desk/ui';

function Provider({ s }: { s: AISettings }) {
  const save = (body: object) => act(api('/ai/settings', 'POST', body), 'Saved');
  const options = [...new Set([s.model, ...s.available_models])];
  const m = s.router_metrics;
  return (
    <div className="space-y-3">
      <Status tone="ok">On-device only · {s.cloud_requests} cloud AI requests</Status>
      <Select label="Provider" value={s.provider} options={[['local', 'Local models (trained commands + Ollama chat)'], ['mock', 'Rule-based mock']]} onChange={(provider) => void save({ provider })} />
      <Select label="Chat model (Ollama)" value={s.model} options={options} onChange={(model) => void save({ model })} />
      <Select label="Vision model (Ollama)" value={s.vision_model} options={[...new Set([s.vision_model, ...s.available_models])]} onChange={(vision_model) => void save({ vision_model })} />
      {!s.available_models.length && <p role="alert" className="text-bad">Ollama is not reachable. Commands still work; open questions will not.</p>}
      <div className="rounded-lg bg-raised p-3 text-xs">{s.router_ready && m ? `Command model: ${m.intents} intents, trained on ${m.training_phrases} phrases, ${Math.round(m.held_out_accuracy * 100)}% on ${m.held_out_phrases} held-out phrases.` : 'Command model not trained. Run: python training/train_router.py'}</div>
    </div>
  );
}

export default function AIConsole() {
  const settings = useResource<AISettings>('ai', '/ai/settings');
  const requests = useResource<AIRequest[]>('ai-requests', '/ai/requests');
  const tools = useResource<{ function: { name: string; description: string } }[]>('ai-tools', '/ai/tools');
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-4">
        <Card title="Chat"><div className="h-[52vh]"><Chat showTools suggestions={['What do you see?', 'Wave with both arms', 'Where is the wooden cube?', 'Recap my day']} /></div></Card>
        <Card title="Request history">
          <Query q={requests} empty={<span className="label">No requests yet.</span>}>{(list) => (
            <div className="max-h-72 overflow-auto"><table className="w-full text-left text-xs"><thead className="text-muted"><tr><th>Prompt</th><th>Provider</th><th>Tools</th><th className="text-right">Latency</th><th className="text-right">Tokens</th></tr></thead>
              <tbody>{list.map((r) => <tr key={r.id} className="border-t border-line align-top"><td className="py-1 pr-2">{r.prompt}{r.error && <div className="text-bad">{r.error}</div>}</td><td>{r.model}</td><td>{r.tools.map((t) => `${t.name}${t.ok ? '' : ' (rejected)'}`).join(', ') || '—'}</td><td className="text-right font-mono">{r.latency_ms} ms</td><td className="text-right font-mono">{r.tokens ?? '—'}</td></tr>)}</tbody></table></div>
          )}</Query>
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Provider settings"><Query q={settings}>{(s) => <Provider s={s} />}</Query></Card>
        <Card title="Restricted tool registry"><Query q={tools}>{(t) => <ul className="m-0 list-none space-y-1 p-0 text-xs">{t.map((x) => <li key={x.function.name}><code>{x.function.name}</code><div className="label">{x.function.description}</div></li>)}</ul>}</Query><p className="label mb-0">All motion passes the same validation layer as manual commands. No arbitrary joint control.</p></Card>
      </div>
    </div>
  );
}
