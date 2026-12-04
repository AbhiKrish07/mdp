import { Mic, Square } from 'lucide-react';
import { useSim } from '@desk/simulation-client';
import { Chat, Status } from '@desk/ui';
import { RobotScene } from '@desk/ui/scene';
import { post } from '../lib';

export default function Companion() {
  const state = useSim((s) => s.state?.audio.assistant_state ?? 'idle');
  const busy = state !== 'idle';
  const talk = () => {
    if (busy) return void post('/control/stop');
    document.querySelector<HTMLInputElement>('input[aria-label="Message"]')?.focus();
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="panel cut flex items-center gap-3 p-2.5">
        <div className="studio size-14 shrink-0 overflow-hidden rounded-xl"><RobotScene showDesk={false} background="#080808" options={{ view: 'front', facing: true }} label="Animated companion" /></div>
        <div className="min-w-0 flex-1"><div className="serif text-[10px] tracking-widest text-accent uppercase">Robot name</div><div className="font-semibold">My Companion</div></div>
        <Status tone={busy ? 'accent' : 'ok'}><span className="capitalize">{busy ? state : 'Ready'}</span></Status>
      </div>
      <div className="flex shrink-0 flex-col items-center">
        <div className="serif text-sm">How can I help you?</div>
        <button type="button" className="orb !size-32 text-accent" data-live={busy} aria-label={busy ? 'Interrupt' : 'Start typing to your companion'} onClick={talk}>
          <span className="grid size-14 place-items-center rounded-full border border-line bg-surface shadow-md">{busy ? <Square size={18} /> : <Mic size={22} />}</span>
        </button>
      </div>
      <div className="min-h-72 flex-1"><Chat history suggestions={['What do you see on my desk?', 'Pick up the wooden cube', 'Where is the wooden cube?', 'Recap my day']} /></div>
    </div>
  );
}
