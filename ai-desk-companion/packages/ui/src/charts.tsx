import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface Series { key: string; label: string }
const STROKES = ['var(--accent)', 'var(--ink)', 'var(--ok)', 'var(--muted)', 'var(--warn)', 'var(--bad)'];

export function TimeChart({ data, series, unit = '', height = 160, xUnit = 's' }: { data: object[]; series: Series[]; unit?: string; height?: number; xUnit?: string }) {
  if (data.length < 2) return <div className="label flex items-center justify-center" style={{ height }}>Collecting samples…</div>;
  return (
    <div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(t) => `${Math.round(t)}${xUnit}`} stroke="var(--muted)" fontSize={10} />
            <YAxis width={44} stroke="var(--muted)" fontSize={10} domain={['auto', 'auto']} tickFormatter={(v) => String(Number(Number(v).toFixed(2)))} />
            <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12 }} labelFormatter={(t) => `t = ${t}s`} formatter={(v) => `${v} ${unit}`} />
            {series.map((s, i) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={STROKES[i % STROKES.length]} dot={false} strokeWidth={1.6} isAnimationActive={false} connectNulls={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {series.length > 1 && <div className="mt-1 flex flex-wrap gap-3">{series.map((s, i) => <span key={s.key} className="label inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3" style={{ background: STROKES[i % STROKES.length] }} />{s.label}</span>)}</div>}
    </div>
  );
}
