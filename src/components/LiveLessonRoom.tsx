import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Mic, MicOff, PhoneOff, RefreshCw, SwitchCamera, Video } from 'lucide-react';
import { supabase } from '../lib/supabase';

export type LiveSessionInfo = {
  id: string;
  room_code: string;
  teacher_name: string;
  student_name: string;
  subject: string | null;
};

type Props = {
  session: LiveSessionInfo;
  role: 'teacher' | 'student';
  onClose: () => void;
};

type SignalPayload = { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function mediaErrorMessage(cause: unknown) {
  const name = cause instanceof DOMException ? cause.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'المتصفح مش سامح بالكاميرا والميكروفون. اسمح بالوصول من إعدادات الموقع وجرب تاني.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'مفيش كاميرا أو ميكروفون متاح على الجهاز ده.';
  if (name === 'NotReadableError') return 'الكاميرا مستخدمة في تطبيق تاني. اقفل التطبيق التاني وجرب تاني.';
  return 'تعذر تشغيل الكاميرا والميكروفون. جرّب مرة أخرى.';
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  const rest = (seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${rest}`;
}

export function LiveLessonRoom({ session, role, onClose }: Props) {
  const [status, setStatus] = useState<'connecting' | 'ready' | 'failed' | 'ended'>('connecting');
  const [error, setError] = useState('');
  const [remoteActive, setRemoteActive] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [elapsed, setElapsed] = useState(0);
  const [switching, setSwitching] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const answerInFlightRef = useRef(false);
  const readyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const offerInFlightRef = useRef(false);
  const facingRef = useRef<'user' | 'environment'>('user');
  const remoteActiveRef = useRef(false);
  const endedRef = useRef(false);

  const sendSignal = useCallback((event: string, payload: SignalPayload) => {
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({ type: 'broadcast', event, payload });
  }, []);

  const flushIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc) return;
    const queued = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const candidate of queued) {
      try { await pc.addIceCandidate(candidate); } catch { /* ignore stale candidates */ }
    }
  }, []);

  const makeOffer = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || remoteActiveRef.current) return;
    if (pc.signalingState === 'have-local-offer' && pc.localDescription) {
      sendSignal('offer', { sdp: pc.localDescription });
      return;
    }
    if (offerInFlightRef.current || pc.signalingState !== 'stable') return;
    offerInFlightRef.current = true;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendSignal('offer', { sdp: offer });
    } catch {
      if (mountedRef.current) setError('تعذر بدء الاتصال بالجلسة. جرّب الخروج والدخول مرة أخرى.');
    } finally {
      offerInFlightRef.current = false;
    }
  }, [sendSignal]);

  const cleanup = useCallback(() => {
    endedRef.current = true;
    remoteActiveRef.current = false;
    if (readyTimerRef.current) {
      window.clearInterval(readyTimerRef.current);
      readyTimerRef.current = null;
    }
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    const channel = channelRef.current;
    channelRef.current = null;
    if (channel && supabase) void supabase.removeChannel(channel);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    endedRef.current = false;
    const client = supabase;
    if (!client) {
      setError('إعداد Supabase غير مكتمل.');
      setStatus('failed');
      return () => { mountedRef.current = false; };
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      setError('المتصفح ده مش بيدعم مكالمات الكاميرا. جرّب Chrome أو Safari حديث.');
      setStatus('failed');
      return () => { mountedRef.current = false; };
    }

    const timer = window.setInterval(() => setElapsed((current) => current + 1), 1000);

    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        if (!mountedRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;

        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        pcRef.current = pc;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        pc.onicecandidate = (event) => {
          if (event.candidate) sendSignal('ice', { candidate: event.candidate.toJSON() });
        };
        pc.ontrack = (event) => {
          if (!mountedRef.current) return;
          const [remoteStream] = event.streams;
          if (remoteVideoRef.current && remoteStream) {
            remoteVideoRef.current.srcObject = remoteStream;
            void remoteVideoRef.current.play().catch(() => undefined);
          }
          remoteActiveRef.current = true;
          if (readyTimerRef.current) {
            window.clearInterval(readyTimerRef.current);
            readyTimerRef.current = null;
          }
          setRemoteActive(true);
          setStatus('ready');
          setError('');
        };
        pc.onconnectionstatechange = () => {
          if (!mountedRef.current || endedRef.current) return;
          if (pc.connectionState === 'failed') {
            setStatus('failed');
            setError('الاتصال بين الطرفين انقطع. جرّب الخروج والدخول للجلسة مرة أخرى.');
          } else if (pc.connectionState === 'connected') {
            setError('');
          }
        };

        const channel = client.channel(`qamar-live-${session.room_code}`, { config: { broadcast: { self: false } } });
        channelRef.current = channel;
        channel.on('broadcast', { event: 'ready' }, () => {
          if (role === 'teacher' && !remoteActiveRef.current) void makeOffer();
        });
        channel.on('broadcast', { event: 'offer' }, ({ payload }: { payload: SignalPayload }) => {
          if (role !== 'student' || !payload?.sdp) return;
          if (pc.remoteDescription) {
            if (pc.localDescription?.type === 'answer') sendSignal('answer', { sdp: pc.localDescription });
            return;
          }
          void (async () => {
            try {
              await pc.setRemoteDescription(payload.sdp as RTCSessionDescriptionInit);
              await flushIce();
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              sendSignal('answer', { sdp: answer });
            } catch {
              if (mountedRef.current) setError('تعذر استقبال اتصال المدرس. جرّب مرة أخرى.');
            }
          })();
        });
        channel.on('broadcast', { event: 'answer' }, ({ payload }: { payload: SignalPayload }) => {
          if (role !== 'teacher' || !payload?.sdp || pc.remoteDescription || answerInFlightRef.current) return;
          if (pc.signalingState !== 'have-local-offer') {
            void makeOffer();
            return;
          }
          answerInFlightRef.current = true;
          void (async () => {
            try {
              await pc.setRemoteDescription(payload.sdp as RTCSessionDescriptionInit);
              await flushIce();
            } catch (cause) {
              if (mountedRef.current && !remoteActiveRef.current) setError('تعذر إكمال الاتصال بالطالب. جرّب مرة أخرى.');
            } finally {
              answerInFlightRef.current = false;
            }
          })();
        });
        channel.on('broadcast', { event: 'ice' }, ({ payload }: { payload: SignalPayload }) => {
          const candidate = payload?.candidate;
          if (!candidate) return;
          void (async () => {
            if (pc.remoteDescription) {
              try { await pc.addIceCandidate(candidate); } catch { /* ignore */ }
            } else {
              pendingIceRef.current.push(candidate);
            }
          })();
        });
        channel.on('broadcast', { event: 'bye' }, () => {
          if (!mountedRef.current) return;
          setStatus('ended');
          setRemoteActive(false);
          cleanup();
        });
        channel.subscribe((subscribeStatus) => {
          if (subscribeStatus !== 'SUBSCRIBED' || !mountedRef.current) return;
          if (role === 'student') {
            const announceReady = () => {
              if (mountedRef.current && !remoteActiveRef.current) sendSignal('ready', {});
            };
            announceReady();
            if (!readyTimerRef.current) readyTimerRef.current = window.setInterval(announceReady, 2000);
          }
        });
      } catch (cause) {
        if (!mountedRef.current) return;
        setError(mediaErrorMessage(cause));
        setStatus('failed');
      }
    })();

    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      cleanup();
    };
  }, [session.room_code, role, makeOffer, sendSignal, flushIce, cleanup]);

  async function endSession() {
    if (endedRef.current) return;
    endedRef.current = true;
    sendSignal('bye', {});
    if (supabase) {
      await supabase.rpc('end_qamar_live_session', { p_session_id: session.id });
    }
    cleanup();
    onClose();
  }

  async function switchCamera() {
    if (switching) return;
    const current = localStreamRef.current;
    const pc = pcRef.current;
    if (!current || !pc) return;
    const nextFacing = facingRef.current === 'user' ? 'environment' : 'user';
    setSwitching(true);
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const nextVideo = next.getVideoTracks()[0];
      const oldVideo = current.getVideoTracks()[0];
      if (!nextVideo) throw new Error('no_camera');
      const sender = pc.getSenders().find((item) => item.track?.kind === 'video');
      await sender?.replaceTrack(nextVideo);
      oldVideo?.stop();
      current.removeTrack(oldVideo);
      current.addTrack(nextVideo);
      if (localVideoRef.current) localVideoRef.current.srcObject = current;
      facingRef.current = nextFacing;
      setFacing(nextFacing);
      nextVideo.enabled = camOn;
    } catch (cause) {
      setError(mediaErrorMessage(cause));
    } finally {
      setSwitching(false);
    }
  }

  function toggleMic() {
    const tracks = localStreamRef.current?.getAudioTracks() ?? [];
    const next = !micOn;
    tracks.forEach((track) => { track.enabled = next; });
    setMicOn(next);
  }

  function toggleCamera() {
    const tracks = localStreamRef.current?.getVideoTracks() ?? [];
    const next = !camOn;
    tracks.forEach((track) => { track.enabled = next; });
    setCamOn(next);
  }

  return (
    <div className="qlive-backdrop" role="presentation">
      <section className="qlive-room" role="dialog" aria-modal="true" aria-label="درس مباشر" dir="rtl">
        <video ref={remoteVideoRef} className="qlive-remote" autoPlay playsInline aria-label="فيديو الطرف الآخر" />
        {!remoteActive && (
          <div className="qlive-waiting" role="status">
            <span className="qlive-waiting-icon"><Video size={30} /></span>
            <h2>{status === 'failed' ? 'مشكلة في الاتصال' : status === 'ended' ? 'انتهت الجلسة' : 'بانتظار الطرف الآخر…'}</h2>
            <p>{status === 'failed' ? 'راجع الرسالة تحت وجرّب الدخول تاني.' : status === 'ended' ? 'تقدر ترجع لقسم تعليم.' : role === 'teacher' ? 'الجلسة هتبدأ لما الطالب يدخل.' : 'المدرس لسه بيدخل الجلسة.'}</p>
            {status === 'connecting' && <span className="qlive-connecting"><RefreshCw size={15} className="qfeed-spin" /> بنجهّز الكاميرا والاتصال</span>}
          </div>
        )}

        <header className="qlive-top">
          <span className={`qlive-badge${status === 'ready' ? ' is-live' : ''}`}>{status === 'ready' ? 'مباشر' : 'اتصال'}</span>
          <strong>{session.subject || 'درس مباشر'}</strong>
          <span className="qlive-timer">{formatDuration(elapsed)}</span>
        </header>

        <span className="qlive-peer-label">{role === 'teacher' ? session.student_name : session.teacher_name}</span>

        <div className="qlive-local-wrap">
          <video ref={localVideoRef} className={`qlive-local${camOn ? '' : ' is-off'}`} muted autoPlay playsInline aria-label="كاميرتك" />
          {!camOn && <span className="qlive-local-off"><CameraOff size={18} /></span>}
        </div>

        {error && <p className="qlive-error" role="alert">{error}</p>}

        <footer className="qlive-controls">
          <button type="button" className={`qlive-control${micOn ? '' : ' is-off'}`} onClick={toggleMic} aria-label={micOn ? 'كتم الميكروفون' : 'تشغيل الميكروفون'}>
            {micOn ? <Mic size={22} /> : <MicOff size={22} />}
            <span>{micOn ? 'كتم' : 'تشغيل'}</span>
          </button>
          <button type="button" className={`qlive-control${camOn ? '' : ' is-off'}`} onClick={toggleCamera} aria-label={camOn ? 'إيقاف الكاميرا' : 'تشغيل الكاميرا'}>
            {camOn ? <Camera size={22} /> : <CameraOff size={22} />}
            <span>{camOn ? 'الكاميرا' : 'مقفولة'}</span>
          </button>
          <button type="button" className="qlive-control" onClick={() => void switchCamera()} disabled={switching} aria-label="تبديل الكاميرا الأمامية والخلفية">
            <SwitchCamera size={22} />
            <span>{facing === 'user' ? 'الخلفية' : 'الأمامية'}</span>
          </button>
          <button type="button" className="qlive-control is-end" onClick={() => void endSession()} aria-label="إنهاء الجلسة">
            <PhoneOff size={22} />
            <span>إنهاء</span>
          </button>
        </footer>
        <p className="qlive-note">جلسة خاصة بين الطالب والمدرس الموثق، وولي الأمر وافق عليها برمز PIN.</p>
      </section>
    </div>
  );
}
