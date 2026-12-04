import type { QueryClient } from '@tanstack/react-query';
import { serverMessageSchema, type AudioFrame, type Sensor, type ServerMessage, type SimEvent, type Snapshot } from '@desk/shared-types';
import { create } from 'zustand';

const TRAIL = 150;
export type Connection = 'connecting' | 'open' | 'closed';

interface SimStore {
  connection: Connection;
  state: Snapshot | null;
  sensors: Sensor[];
  trails: Record<string, { t: number; value: number | null }[]>;
  audio: AudioFrame | null;
  events: SimEvent[];
  streams: Record<number, string>;
  speech: { transcript: string; confidence: number; wake: boolean; at: number } | null;
  latencyMs: number | null;
  lastError: { detail: string; at: number } | null;
  apply: (msg: ServerMessage) => void;
}

export const useSim = create<SimStore>((set) => ({
  connection: 'connecting', state: null, sensors: [], trails: {}, audio: null, events: [], streams: {},
  speech: null, latencyMs: null, lastError: null,
  apply: (msg) =>
    set((s) => {
      switch (msg.type) {
        case 'state':
          return { state: msg.data };
        case 'sensors': {
          const trails = { ...s.trails };
          for (const c of msg.data) {
            const prev = trails[c.id] ?? [];
            const last = prev[prev.length - 1];
            if (last && c.t < last.t) trails[c.id] = [{ t: c.t, value: c.value }];
            else if (!last || c.t > last.t) trails[c.id] = [...prev.slice(1 - TRAIL), { t: c.t, value: c.value }];
          }
          return { sensors: msg.data, trails };
        }
        case 'audio':
          return { audio: msg.data };
        case 'event':
          return { events: [msg.data, ...s.events].slice(0, 100) };
        case 'speech':
          return { speech: { ...msg.data, at: msg.ts } };
        case 'ai.delta': {
          const id = msg.data.conversation_id;
          return { streams: { ...s.streams, [id]: (s.streams[id] ?? '') + msg.data.text } };
        }
        case 'ai.done': {
          const streams = { ...s.streams };
          delete streams[msg.data.conversation_id];
          return { streams };
        }
        case 'error':
          return { lastError: { detail: msg.data.detail, at: msg.ts } };
        default:
          return {};
      }
    }),
}));

let socket: WebSocket | null = null;

/** Open the shared event stream; reconnects with backoff. Returns a disposer. */
export function connect(queries: QueryClient): () => void {
  let stopped = false;
  let delay = 500;
  let retry: ReturnType<typeof setTimeout>;
  let sentAt = 0;
  const ping = setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN) {
      sentAt = performance.now();
      socket.send(JSON.stringify({ type: 'ping', id: 1 }));
    }
  }, 2000);
  const open = () => {
    useSim.setState({ connection: 'connecting' });
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    socket = ws;
    ws.onopen = () => {
      delay = 500;
      useSim.setState({ connection: 'open', streams: {} });
      void queries.invalidateQueries();
    };
    ws.onmessage = (e) => {
      const parsed = serverMessageSchema.safeParse(JSON.parse(e.data));
      if (!parsed.success) {
        console.warn('Ignored malformed server message', parsed.error.issues[0]);
        return;
      }
      const msg = parsed.data;
      if (msg.type === 'pong') useSim.setState({ latencyMs: Math.round(performance.now() - sentAt) });
      else if (msg.type === 'data.changed') for (const key of msg.data.keys) void queries.invalidateQueries({ queryKey: [key] });
      else useSim.getState().apply(msg);
    };
    ws.onclose = () => {
      if (stopped) return;
      useSim.setState({ connection: 'closed', latencyMs: null });
      retry = setTimeout(open, delay);
      delay = Math.min(delay * 2, 5000);
    };
  };
  open();
  return () => {
    stopped = true;
    clearInterval(ping);
    clearTimeout(retry);
    socket?.close();
  };
}

export function sendDrive(linear: number, angular: number) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'drive', data: { linear, angular } }));
}
