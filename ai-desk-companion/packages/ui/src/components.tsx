import { AlertTriangle, Inbox, Loader2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useSim } from '@desk/simulation-client';
import { create } from 'zustand';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({ variant = 'secondary', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: 'orange border-transparent hover:brightness-110',
    secondary: 'key border-line text-ink hover:brightness-105',
    ghost: 'border-transparent hover:bg-raised',
    danger: 'bg-bad text-white border-transparent hover:brightness-110',
  };
  return <button type="button" {...p} className={cx('inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[13px] font-medium transition disabled:opacity-45 disabled:pointer-events-none', styles[variant], className)} />;
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('panel rise p-4 min-w-0', className)}>
      {(title || actions) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          <h2 className="serif m-0 text-[19px] leading-tight">{title}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export type Tone = 'ok' | 'warn' | 'bad' | 'muted' | 'accent';
const TONE: Record<Tone, string> = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', muted: 'bg-muted', accent: 'bg-accent' };
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs"><span className={cx('size-2 rounded-full', TONE[tone])} />{children}</span>;
}
export const Badge = ({ children }: { children: ReactNode }) => <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-muted uppercase">{children}</span>;
export const SimBadge = () => <Badge>Simulated</Badge>;

/** Slider with numeric entry. Commits on release / Enter; follows the live value otherwise. */
export function Slider({ label, value, min, max, step = 1, unit = '', onCommit, disabled }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onCommit: (v: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const dragging = useRef(false);
  const shown = draft ?? String(Number(value.toFixed(3)));
  const commit = () => {
    dragging.current = false;
    if (draft !== null && draft !== '' && Number.isFinite(Number(draft))) onCommit(Number(draft));
    setDraft(null);
  };
  return (
    <div className={cx('grid grid-cols-[1fr_auto] items-center gap-x-3', disabled && 'opacity-50')}>
      <span className="label">{label}</span>
      <span className="flex items-center gap-1">
        <input aria-label={`${label} value`} className="field !w-20 !py-0.5 text-right font-mono text-xs" type="number" min={min} max={max} step={step} value={shown} disabled={disabled}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
        <span className="label w-6">{unit}</span>
      </span>
      <input className="col-span-2" aria-label={label} type="range" min={min} max={max} step={step} value={Number(shown)} disabled={disabled}
        onPointerDown={() => (dragging.current = true)} onChange={(e) => { setDraft(e.target.value); if (!dragging.current) onCommit(Number(e.target.value)), setDraft(null); }} onPointerUp={commit} />
    </div>
  );
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1">
      <span><span className="block">{label}</span>{hint && <span className="label block">{hint}</span>}</span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={cx('relative h-5 w-9 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-accent', checked ? 'bg-accent' : 'bg-line')}>
        <span className={cx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
      </span>
    </label>
  );
}

export function Select({ label, value, options, onChange }: { label: string; value: string; options: (string | [string, string])[]; onChange: (v: string) => void }) {
  return (
    <label className="block"><span className="label">{label}</span>
      <select className="field mt-0.5" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o.replace(/_/g, ' ')]; return <option key={v} value={v}>{l}</option>; })}
      </select>
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="inline-flex flex-wrap gap-1 rounded-lg bg-raised p-1">
      {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)} className={cx('rounded-md border-0 px-3 py-1 text-xs font-medium', k === value ? 'bg-surface text-ink shadow-sm' : 'bg-transparent text-muted')}>{l}</button>)}
    </div>
  );
}

export function Modal({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[min(520px,92vw)] rounded-2xl border border-line bg-surface p-5 text-ink backdrop:bg-black/40">
      <header className="mb-3 flex items-center justify-between"><h2 className="m-0 text-base">{title}</h2><Button variant="ghost" aria-label="Close" onClick={onClose}><X size={16} /></Button></header>
      {open && children}
    </dialog>
  );
}

export const Tooltip = ({ text, children }: { text: string; children: ReactNode }) => (
  <span className="group relative inline-flex">{children}<span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[11px] text-bg opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100">{text}</span></span>
);

interface Toast { id: number; text: string; tone: Tone }
const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));
let toastId = 0;
export function notify(text: string, tone: Tone = 'accent') {
  const id = ++toastId;
  useToasts.setState((s) => ({ items: [...s.items.slice(-3), { id, text, tone }] }));
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), 4500);
}
export const notifyError = (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'bad');
/** Run an action and surface failures as a notification. */
export const act = <T,>(p: Promise<T>, success?: string) => p.then((r) => { if (success) notify(success, 'ok'); return r; }, (e) => { notifyError(e); return undefined; });

export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div aria-live="polite" className="fixed top-16 right-4 z-50 flex max-w-sm flex-col gap-2">
      <AnimatePresence>
        {items.map((t) => <motion.div key={t.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-lg border border-line bg-surface px-3 py-2 shadow-lg"><Status tone={t.tone}><span className="whitespace-normal">{t.text}</span></Status></motion.div>)}
      </AnimatePresence>
    </div>
  );
}

export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 py-8 text-center text-muted"><Inbox size={22} /><div className="text-ink">{title}</div>{hint && <div className="text-xs">{hint}</div>}{action}</div>
);
export const Loading = ({ label = 'Loading' }: { label?: string }) => <div role="status" className="flex items-center justify-center gap-2 py-8 text-muted"><Loader2 className="animate-spin" size={16} />{label}…</div>;
export const ErrorState = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="flex flex-col items-center gap-2 py-8 text-center"><AlertTriangle className="text-bad" size={22} /><div>{error instanceof Error ? error.message : 'Something went wrong'}</div>{retry && <Button onClick={retry}>Try again</Button>}</div>
);
export function Query<T>({ q, children, empty }: { q: { data?: T; error: unknown; isPending: boolean; refetch: () => unknown }; children: (d: T) => ReactNode; empty?: ReactNode }) {
  if (q.data === undefined) return q.error ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  if (empty && Array.isArray(q.data) && q.data.length === 0) return <>{empty}</>;
  return <>{children(q.data)}</>;
}

export function ConnectionBanner() {
  const c = useSim((s) => s.connection);
  if (c === 'open') return null;
  return <div role="alert" className="bg-warn px-4 py-1.5 text-center text-xs font-medium text-white">{c === 'connecting' ? 'Connecting to the simulator…' : 'Disconnected from the simulator. Values shown may be stale; reconnecting…'}</div>;
}

export const Stat = ({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) => (
  <div className="min-w-0"><div className="label truncate">{label}</div><div className="serif text-2xl leading-tight">{value}<span className="label ml-1">{unit}</span></div></div>
);

export function Waveform({ samples, bars, height = 90, label }: { samples?: number[]; bars?: boolean; height?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    g.clearRect(0, 0, c.width, c.height);
    const color = getComputedStyle(c).color;
    g.strokeStyle = g.fillStyle = color;
    const data = samples ?? [];
    if (bars) data.forEach((v, i) => g.fillRect((i * c.width) / data.length, c.height * (1 - v), c.width / data.length - 2, c.height * v));
    else {
      g.lineWidth = 1.5;
      g.beginPath();
      data.forEach((v, i) => g[i ? 'lineTo' : 'moveTo']((i * c.width) / (data.length - 1), c.height / 2 - v * (c.height / 2 - 2)));
      if (!data.length) { g.moveTo(0, c.height / 2); g.lineTo(c.width, c.height / 2); }
      g.stroke();
    }
  }, [samples, bars]);
  return <canvas ref={ref} role="img" aria-label={label} width={600} height={height} className="w-full rounded-lg bg-raised text-accent" style={{ height }} />;
}

export const Meter = ({ value, label, tone = 'accent' }: { value: number; label: string; tone?: Tone }) => (
  <div role="meter" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-raised"><div className={cx('h-full transition-all', TONE[tone])} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} /></div>
);
