import { useCallback, useEffect, useRef, useState } from 'react';
import { api, useSim } from '@desk/simulation-client';
import { act, Button, Card, Status } from '@desk/ui';

/** The computer's real camera. A frame is analysed only on click, by a model running on this computer. */
export function Webcam() {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const wanted = useRef(false);
  const [live, setLive] = useState(false);
  const [message, setMessage] = useState('');
  const blocked = useSim((s) => s.state?.privacy.switch);
  const stop = useCallback(() => {
    wanted.current = false;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(false);
  }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => { if (blocked) stop(); }, [blocked, stop]);
  const start = async () => {
    wanted.current = true;
    setMessage('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
      if (!wanted.current) return s.getTracks().forEach((t) => t.stop());
      stream.current = s;
      video.current!.srcObject = s;
      setLive(true);
    } catch {
      setMessage('Camera unavailable or permission denied.');
    }
  };
  const analyse = async () => {
    if (!video.current) return;
    const c = document.createElement('canvas');
    c.width = 640; c.height = 480;
    c.getContext('2d')!.drawImage(video.current, 0, 0, 640, 480);
    setMessage('Analysing on this computer…');
    const r = await act(api<{ summary: string }>('/camera/analyze-image', 'POST', { image: c.toDataURL('image/jpeg', 0.7) }));
    setMessage(r?.summary ?? 'Analysis failed.');
  };
  return (
    <Card title="Computer camera (real, opt-in)" actions={live ? <Status tone="bad">Computer camera ACTIVE</Status> : <Status tone="muted">off</Status>}>
      <video ref={video} autoPlay muted playsInline className={live ? 'mb-2 w-full max-w-md rounded-lg' : 'hidden'} />
      <div className="flex gap-2">
        {live ? <Button variant="danger" onClick={stop}>Turn camera off</Button> : <Button disabled={blocked} onClick={() => void start()}>Turn camera on</Button>}
        <Button disabled={!live} onClick={() => void analyse()}>Analyse frame (local AI)</Button>
      </div>
      <p className="label mb-0">{blocked ? 'Blocked by the privacy switch.' : 'Preview and analysis stay on this computer.'}</p>
      {message && <p className="mb-0">{message}</p>}
    </Card>
  );
}
