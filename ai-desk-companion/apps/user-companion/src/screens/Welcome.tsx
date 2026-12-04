import { ArrowRight } from 'lucide-react';
import { RobotScene } from '@desk/ui/scene';

export function Welcome({ onDone }: { onDone: () => void }) {
  return (
    <div className="blueprint flex h-dvh justify-center">
      <div className="flex w-full max-w-md flex-col px-6 pt-10 pb-6">
        <div className="serif rise text-sm tracking-[0.35em] uppercase">Desk Companion</div>
        <h1 className="rise m-0 mt-4 text-[34px] leading-[1.12]">A robot that notices your desk</h1>
        <p className="rise mt-3 mb-0 max-w-xs text-white/85">Private AI on your own computer, gentle break check-ins, and a little help finding things.</p>
        <div className="min-h-0 flex-1"><RobotScene showDesk={false} background="transparent" options={{ view: 'front', facing: true }} label="Your companion robot" /></div>
        <button type="button" onClick={onDone} className="cut serif flex items-center justify-center gap-2 border-0 bg-[#1d1c21] py-4 text-sm tracking-widest text-white uppercase">Get started <ArrowRight size={16} /></button>
        <div className="mt-3 text-center text-[11px] text-white/70">This is a virtual companion running in a simulator.</div>
      </div>
    </div>
  );
}
