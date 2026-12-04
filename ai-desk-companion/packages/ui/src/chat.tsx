import { ArrowUp, Check, Mic, Square, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Conversation, Message, Preferences } from '@desk/shared-types';
import { api, useMicActive, useResource, useSim } from '@desk/simulation-client';
import { act, Button, cx, Empty, ErrorState, Loading, notify, Tooltip } from './components';

type Recognition = { start(): void; abort(): void; lang: string; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onend: () => void; onerror: (e: { error: string }) => void };
const recognitionCtor = () => (window as unknown as Record<string, new () => Recognition>).SpeechRecognition ?? (window as unknown as Record<string, new () => Recognition>).webkitSpeechRecognition;

/** Opt-in browser dictation. The browser vendor may process this audio remotely, which is disclosed in Settings. */
function useDictation(onText: (t: string) => void) {
  const ref = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  useEffect(() => () => { ref.current?.abort(); }, []);
  const toggle = () => {
    if (listening) return ref.current?.abort();
    const Ctor = recognitionCtor();
    if (!Ctor) return notify('Speech recognition is not supported in this browser', 'warn');
    const r = new Ctor();
    r.lang = navigator.language;
    r.onresult = (e) => onText(e.results[0][0].transcript);
    r.onerror = (e) => e.error !== 'aborted' && notify(`Speech recognition: ${e.error}`, 'warn');
    r.onend = () => { setListening(false); useMicActive.setState({ active: false }); };
    ref.current = r;
    r.start();
    setListening(true);
    useMicActive.setState({ active: true });
  };
  return { listening, toggle };
}

export function Chat({ showTools, suggestions = [], history }: { showTools?: boolean; suggestions?: string[]; history?: boolean }) {
  const [cid, setCid] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const conversations = useResource<Conversation[]>('conversations');
  const messages = useResource<Message[]>('conversations', cid ? `/conversations/${cid}/messages` : null);
  const stream = useSim((s) => (cid ? s.streams[cid] : undefined));
  const speech = useSim((s) => s.speech);
  const voice = useSim((s) => s.state?.audio.assistant_state ?? 'idle');
  const prefs = useResource<Preferences>('preferences');
  const dictation = useDictation(setDraft);
  const end = useRef<HTMLDivElement>(null);
  const seenSpeech = useRef(speech?.at);
  const list = cid ? (messages.data ?? []) : [];

  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [list.length, stream, pending]);
  useEffect(() => { if (speech && speech.at !== seenSpeech.current) { seenSpeech.current = speech.at; if (!speech.wake) setDraft(speech.transcript); } }, [speech]); // wake-word speech is answered by the voice loop

  const send = async (text: string) => {
    if (!text.trim() || pending !== null) return;
    setPending(text);
    setDraft('');
    let id = cid;
    // New conversations learn their id from the first stream chunk so cancel works immediately.
    const unsubscribe = useSim.subscribe((s) => { const k = Object.keys(s.streams)[0]; if (!id && k) { id = Number(k); setCid(id); } });
    const poll = !id ? setTimeout(() => void api<Conversation[]>('/conversations').then((c) => { if (!id && c[0]) { id = c[0].id; setCid(id); } }), 60) : undefined;
    const r = await act(api<{ conversation_id: number; text: string; cancelled: boolean }>('/ai/chat', 'POST', { message: text, conversation_id: cid }));
    unsubscribe();
    clearTimeout(poll);
    if (r) {
      setCid(r.conversation_id);
      if (prefs.data?.voice_replies && r.text && 'speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(r.text));
    } else setDraft(text);
    await messages.refetch();
    setPending(null);
  };
  const cancel = () => { speechSynthesis?.cancel(); if (cid) void act(api(`/ai/cancel/${cid}`, 'POST')); };

  return (
    <div className={cx('grid h-full min-h-0 gap-3', history && 'md:grid-cols-[200px_1fr]')}>
      {history && (
        <aside className="flex max-h-20 min-h-0 flex-col gap-1 overflow-auto md:max-h-none" aria-label="Conversation history">
          <Button onClick={() => setCid(null)}>New conversation</Button>
          {conversations.data?.map((c) => (
            <div key={c.id} className={cx('flex items-center rounded-lg', c.id === cid && 'bg-raised')}>
              <button className="min-w-0 flex-1 truncate border-0 bg-transparent px-2 py-1.5 text-left text-xs text-ink" onClick={() => setCid(c.id)}>{c.title}</button>
              <Button variant="ghost" aria-label={`Delete ${c.title}`} onClick={() => void act(api(`/conversations/${c.id}`, 'DELETE')).then(() => c.id === cid && setCid(null))}><Trash2 size={13} /></Button>
            </div>
          ))}
          {conversations.data?.length === 0 && <span className="label">No conversations yet.</span>}
        </aside>
      )}
      <div className="flex min-h-0 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-1" aria-live="polite">
          {cid && messages.isPending && <Loading />}
          {cid && messages.error && <ErrorState error={messages.error} retry={() => void messages.refetch()} />}
          {!list.length && pending === null && !(cid && messages.isPending) && (
            <Empty title="Start a conversation" hint="Ask a question, or try one of these." action={<div className="flex flex-wrap justify-center gap-1.5">{suggestions.map((s) => <Button key={s} onClick={() => void send(s)}>{s}</Button>)}</div>} />
          )}
          {list.map((m) => (
            <div key={m.id} className={cx('max-w-[85%] rounded-2xl px-3.5 py-2', m.role === 'user' ? 'ml-auto bg-accent text-accent-ink' : 'bg-raised')}>
              <div className="whitespace-pre-wrap">{m.content}</div>
              {showTools && m.tools.map((t, i) => <div key={i} className="mt-1 flex items-center gap-1 font-mono text-[11px] text-muted">{t.ok ? <Check size={11} /> : <X size={11} />}{t.name}({JSON.stringify(t.arguments)})</div>)}
            </div>
          ))}
          {pending !== null && !list.some((m, i) => i >= list.length - 2 && m.role === 'user' && m.content === pending) && <div className="ml-auto max-w-[85%] rounded-2xl bg-accent px-3.5 py-2 text-accent-ink">{pending}</div>}
          {pending !== null && <div className="max-w-[85%] rounded-2xl bg-raised px-3.5 py-2">{stream ?? <span className="animate-pulse text-muted">{voice === 'idle' ? 'Thinking' : voice}…</span>}</div>}
          <div ref={end} />
        </div>
        <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
          {prefs.data?.speech_recognition && <Tooltip text={dictation.listening ? 'Stop dictation' : 'Dictate'}><Button aria-label="Voice input" variant={dictation.listening ? 'danger' : 'secondary'} onClick={dictation.toggle}><Mic size={15} /></Button></Tooltip>}
          <input aria-label="Message" className="field" placeholder={dictation.listening ? 'Listening…' : 'Message your companion'} value={draft} maxLength={4000} onChange={(e) => setDraft(e.target.value)} />
          {pending !== null ? <Button aria-label="Cancel reply" onClick={cancel}><Square size={14} /></Button> : <Button aria-label="Send" type="submit" variant="primary" disabled={!draft.trim()}><ArrowUp size={15} /></Button>}
        </form>
      </div>
    </div>
  );
}
