import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';

/** Visible app-wide so a "microphone active" indicator can never be out of sync. */
export const useMicActive = create<{ active: boolean }>(() => ({ active: false }));

export interface MicLevels { wave: number[]; spectrum: number[]; level: number; db: number; voice: boolean }

/**
 * Real computer microphone monitoring. Audio is analysed in this browser tab only:
 * it is never recorded, stored or sent to the simulator.
 */
export function useRealMic(gain = 1, sensitivity = 0.6) {
  const [status, setStatus] = useState<'off' | 'requesting' | 'live' | 'denied' | 'unavailable'>('off');
  const [levels, setLevels] = useState<MicLevels | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const generation = useRef(0);
  const params = useRef({ gain, sensitivity });
  params.current = { gain, sensitivity };

  const stop = useCallback(() => {
    generation.current++;
    cleanup.current?.();
    cleanup.current = null;
    useMicActive.setState({ active: false });
    setLevels(null);
    setStatus('off');
  }, []);

  const start = useCallback(async () => {
    stop();
    const mine = generation.current;
    if (!navigator.mediaDevices?.getUserMedia) return setStatus('unavailable');
    setStatus('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      if (mine === generation.current) setStatus((e as Error).name === 'NotAllowedError' ? 'denied' : 'unavailable');
      return;
    }
    if (mine !== generation.current) return stream.getTracks().forEach((t) => t.stop()); // cancelled while prompting
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const time = new Float32Array(analyser.fftSize);
    const freq = new Uint8Array(analyser.frequencyBinCount);
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(time);
      analyser.getByteFrequencyData(freq);
      const g = params.current.gain;
      const rms = Math.sqrt(time.reduce((a, v) => a + (v * g) ** 2, 0) / time.length);
      const db = 20 * Math.log10(Math.max(rms, 1e-5));
      setLevels({
        wave: Array.from({ length: 96 }, (_, i) => Math.max(-1, Math.min(1, time[i * 10] * g))),
        spectrum: Array.from({ length: 48 }, (_, i) => freq[i * 4] / 255),
        level: Math.min(1, rms * 5), db: Math.round(db), voice: db > -12 - 36 * params.current.sensitivity,
      });
    }, 66);
    cleanup.current = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    };
    useMicActive.setState({ active: true });
    setStatus('live');
  }, [stop]);

  useEffect(() => stop, [stop]);
  return { status, levels, start, stop };
}

export function speakerTest(volume: number) {
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  gain.gain.value = volume * 0.25;
  gain.connect(ctx.destination);
  [523, 659, 784].forEach((f, i) => {
    const o = ctx.createOscillator();
    o.frequency.value = f;
    o.connect(gain);
    o.start(ctx.currentTime + i * 0.16);
    o.stop(ctx.currentTime + i * 0.16 + 0.13);
  });
  setTimeout(() => void ctx.close(), 800);
}
