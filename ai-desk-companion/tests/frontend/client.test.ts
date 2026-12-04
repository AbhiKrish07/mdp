import { describe, expect, it, vi } from 'vitest';
import { serverMessageSchema } from '@desk/shared-types';
import { api, ApiError, driveFor, useKeyPrefs, useSim } from '@desk/simulation-client';

describe('drive mapping', () => {
  it('combines held keys with speed and sensitivity', () => {
    expect(driveFor(new Set(['forward', 'left']), 0.5, 0.4)).toEqual({ linear: 0.5, angular: 0.4 });
    expect(driveFor(new Set(['forward', 'back']), 1, 1)).toEqual({ linear: 0, angular: 0 });
  });
  it('rebinding swaps keys so each code has one action', () => {
    useKeyPrefs.getState().bind('forward', 'KeyS');
    const keys = useKeyPrefs.getState().keys;
    expect(keys.forward).toBe('KeyS');
    expect(keys.back).toBe('KeyW');
  });
});

describe('event stream', () => {
  it('rejects malformed messages', () => {
    expect(serverMessageSchema.safeParse({ v: 1, ts: 0, type: 'state', data: {} }).success).toBe(false);
    expect(serverMessageSchema.safeParse({ v: 2, ts: 0, type: 'pong', data: { id: 1 } }).success).toBe(false);
  });
  it('accumulates AI chunks and clears them when done', () => {
    const { apply } = useSim.getState();
    apply({ v: 1, ts: 0, type: 'ai.delta', data: { conversation_id: 3, text: 'Hel' } });
    apply({ v: 1, ts: 0, type: 'ai.delta', data: { conversation_id: 3, text: 'lo' } });
    expect(useSim.getState().streams[3]).toBe('Hello');
    apply({ v: 1, ts: 0, type: 'ai.done', data: { conversation_id: 3, cancelled: false } });
    expect(useSim.getState().streams[3]).toBeUndefined();
  });
});

describe('api errors', () => {
  it('reports an unreachable backend', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('x')));
    await expect(api('/state')).rejects.toMatchObject({ code: 'offline' });
  });
  it('keeps the server error code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'latched', code: 'estop_active' }), { status: 409 })));
    const error = (await api('/gestures/point', 'POST').catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('estop_active');
  });
});
