import React, { useEffect, useRef, useState } from 'react';
import {
  DeviceChannelMessage,
  getRoomInTopic,
  getRoomStateTopic,
  LiveDeviceSession,
  loadDeviceSession,
  normalizeDigits,
  openDevicesChannel,
} from '../utils/devicesChannel';
import { createSimpleMqttClient, SimpleMqttClient } from '../utils/mqttLight';
import { playTone } from './SoundConfetti';

interface StudentDeviceClientProps {
  onClose: () => void;
}

export const StudentDeviceClient: React.FC<StudentDeviceClientProps> = ({ onClose }) => {
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState(() => loadDeviceSession()?.roomCode || '');
  const [playerId] = useState(() => `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [session, setSession] = useState<LiveDeviceSession | null>(() => loadDeviceSession());
  const [error, setError] = useState('');
  const [timeLeftSec, setTimeLeftSec] = useState(0);
  const [submittedQIdx, setSubmittedQIdx] = useState<number | null>(null);
  const [soundOn, setSoundOn] = useState(true);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const mqttRef = useRef<SimpleMqttClient | null>(null);
  const activeCodeRef = useRef<string>('');
  const joinedRef = useRef<boolean>(false);
  const pendingJoinRef = useRef<{ code: string; name: string; timer: number } | null>(null);
  const lastBeepSecRef = useRef<number>(-1);

  useEffect(() => {
    const ch = openDevicesChannel();
    channelRef.current = ch;

    const handleIncomingSession = (next: LiveDeviceSession | null) => {
      if (!next) return;
      if (activeCodeRef.current && next.roomCode !== activeCodeRef.current) return;

      setSession(next);

      if (pendingJoinRef.current && next.roomCode === pendingJoinRef.current.code) {
        const pending = pendingJoinRef.current;
        window.clearTimeout(pending.timer);
        pendingJoinRef.current = null;
        setConnecting(false);
        setError('');
        setJoined(true);
        joinedRef.current = true;

        const joinMsg: DeviceChannelMessage = {
          type: 'JOIN_PLAYER',
          roomCode: pending.code,
          playerId,
          name: pending.name,
        };
        ch?.postMessage(joinMsg);
        mqttRef.current?.publish(getRoomInTopic(pending.code), JSON.stringify(joinMsg));
        playTone('success', soundOn);
      }
    };

    const onMsg = (ev: MessageEvent<DeviceChannelMessage>) => {
      if (ev.data?.type === 'SYNC_STATE') {
        handleIncomingSession(ev.data.session);
      }
    };

    const onStorage = () => {
      handleIncomingSession(loadDeviceSession());
    };

    ch?.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);

    const poll = setInterval(() => {
      const local = loadDeviceSession();
      if (local && (!activeCodeRef.current || local.roomCode === activeCodeRef.current)) {
        handleIncomingSession(local);
      }
    }, 600);

    return () => {
      if (pendingJoinRef.current) {
        window.clearTimeout(pendingJoinRef.current.timer);
      }
      ch?.removeEventListener('message', onMsg);
      ch?.close();
      mqttRef.current?.close();
      mqttRef.current = null;
      window.removeEventListener('storage', onStorage);
      clearInterval(poll);
    };
  }, [playerId, soundOn]);

  // Student countdown timer with audio tick every second
  useEffect(() => {
    const q = session?.currentQuestion;
    if (!q || session?.phase !== 'question') {
      setTimeLeftSec(0);
      lastBeepSecRef.current = -1;
      return;
    }

    const myAlreadyAnswered = submittedQIdx === q.index;
    const tick = () => {
      const elapsed = Date.now() - q.startedAt;
      const rem = Math.max(0, Math.ceil((q.durationSec * 1000 - elapsed) / 1000));
      setTimeLeftSec(rem);

      if (joinedRef.current && !myAlreadyAnswered) {
        if (rem > 0 && rem !== lastBeepSecRef.current) {
          lastBeepSecRef.current = rem;
          playTone(rem <= 5 ? 'urgentTick' : 'tick', soundOn);
        } else if (rem === 0 && lastBeepSecRef.current !== 0) {
          lastBeepSecRef.current = 0;
          playTone('error', soundOn);
        }
      }
    };
    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [session?.phase, session?.currentQuestion, submittedQIdx, soundOn]);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const cleanCode = normalizeDigits(roomCode).replace(/\s+/g, '');

    if (trimmedName.length < 2) {
      setError('فضلاً اكتب اسمك الكريم.');
      return;
    }
    if (!/^\d{4}$/.test(cleanCode)) {
      setError('فضلاً أدخل رمز الغرفة المكون من ٤ أرقام (بالعربية أو الإنجليزية).');
      return;
    }

    setError('');
    setConnecting(true);
    activeCodeRef.current = cleanCode;

    // 1. Check same-browser session immediately
    const latest = loadDeviceSession();
    if (latest && latest.roomCode === cleanCode) {
      setSession(latest);
      setConnecting(false);
      setJoined(true);
      joinedRef.current = true;

      const joinMsg: DeviceChannelMessage = {
        type: 'JOIN_PLAYER',
        roomCode: cleanCode,
        playerId,
        name: trimmedName,
      };
      channelRef.current?.postMessage(joinMsg);

      mqttRef.current?.close();
      const mqtt = createSimpleMqttClient();
      mqttRef.current = mqtt;
      mqtt.subscribe(getRoomStateTopic(cleanCode));
      mqtt.onMessage((_t, payload) => {
        try {
          const msg = JSON.parse(payload) as DeviceChannelMessage;
          if (msg?.type === 'SYNC_STATE' && msg.session.roomCode === cleanCode) {
            setSession(msg.session);
          }
        } catch {
          // ignore
        }
      });
      mqtt.publish(getRoomInTopic(cleanCode), JSON.stringify(joinMsg));
      playTone('success', soundOn);
      return;
    }

    // 2. Otherwise connect cross-device via MQTT & BroadcastChannel REQUEST_SYNC
    if (pendingJoinRef.current) {
      window.clearTimeout(pendingJoinRef.current.timer);
    }

    const timeoutId = window.setTimeout(() => {
      if (pendingJoinRef.current && !joinedRef.current) {
        pendingJoinRef.current = null;
        setConnecting(false);
        setError('لم يتم العثور على غرفة بهذا الرمز حاليًا. تأكد أن المعلم فتح تبويب «📱 مسابقة الأجهزة».');
      }
    }, 7000);

    pendingJoinRef.current = { code: cleanCode, name: trimmedName, timer: timeoutId };

    const reqPayload = JSON.stringify({
      type: 'REQUEST_SYNC',
      roomCode: cleanCode,
    } satisfies DeviceChannelMessage);

    channelRef.current?.postMessage({
      type: 'REQUEST_SYNC',
      roomCode: cleanCode,
    } satisfies DeviceChannelMessage);

    mqttRef.current?.close();
    const mqtt = createSimpleMqttClient();
    mqttRef.current = mqtt;
    mqtt.subscribe(getRoomStateTopic(cleanCode));
    mqtt.onStatus((ok) => {
      if (ok && pendingJoinRef.current) {
        mqtt.publish(getRoomInTopic(cleanCode), reqPayload);
      }
    });
    mqtt.onMessage((_topic, payload) => {
      try {
        const msg = JSON.parse(payload) as DeviceChannelMessage;
        if (msg?.type === 'SYNC_STATE' && msg.session.roomCode === cleanCode) {
          setSession(msg.session);
          if (pendingJoinRef.current && pendingJoinRef.current.code === cleanCode) {
            const p = pendingJoinRef.current;
            window.clearTimeout(p.timer);
            pendingJoinRef.current = null;
            setConnecting(false);
            setError('');
            setJoined(true);
            joinedRef.current = true;
            const joinMsg: DeviceChannelMessage = {
              type: 'JOIN_PLAYER',
              roomCode: cleanCode,
              playerId,
              name: p.name,
            };
            channelRef.current?.postMessage(joinMsg);
            mqtt.publish(getRoomInTopic(cleanCode), JSON.stringify(joinMsg));
            playTone('success', soundOn);
          }
        }
      } catch {
        // ignore
      }
    });
    mqtt.publish(getRoomInTopic(cleanCode), reqPayload);
  };

  const handleAnswer = (idx: number) => {
    if (!session?.currentQuestion || session.phase !== 'question') return;
    if (submittedQIdx === session.currentQuestion.index) return;

    setSubmittedQIdx(session.currentQuestion.index);
    const msg: DeviceChannelMessage = {
      type: 'SUBMIT_ANSWER',
      roomCode: session.roomCode,
      playerId,
      questionIndex: session.currentQuestion.index,
      choiceIndex: idx,
      submittedAt: Date.now(),
    };
    channelRef.current?.postMessage(msg);
    mqttRef.current?.publish(getRoomInTopic(session.roomCode), JSON.stringify(msg));
    playTone('click', soundOn);
  };

  const me = session?.players.find((p) => p.id === playerId);
  const ranked = session
    ? [...session.players].sort((a, b) => b.score - a.score || a.totalResponseMs - b.totalResponseMs)
    : [];
  const myRank = ranked.findIndex((p) => p.id === playerId) + 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl animate-pop">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-xl font-black text-turq-900">📱 الانضمام لمسابقة الأجهزة</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSoundOn((v) => !v)}
              className="rounded-xl bg-slate-100 px-2.5 py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-200"
              title={soundOn ? 'كتم الصوت' : 'تفعيل الصوت'}
            >
              {soundOn ? '🔊' : '🔇'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-100 px-3 py-1.5 text-sm font-black text-slate-700 hover:bg-slate-200"
            >
              إغلاق ✕
            </button>
          </div>
        </div>

        {!joined ? (
          <form onSubmit={handleJoin} className="mt-5 space-y-4">
            <label className="block">
              <span className="mb-1 block text-sm font-black text-slate-700">اسم الطالب</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="اكتب اسمك"
                className="w-full rounded-2xl border-2 border-slate-200 p-3 text-base font-bold focus:border-turq-400 focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-sm font-black text-slate-700">
                رمز الغرفة (يقبل الأرقام العربية ١٢٣٤ أو الإنجليزية 1234)
              </span>
              <input
                type="text"
                inputMode="text"
                required
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value)}
                placeholder="مثال: 1234 أو ١٢٣٤"
                className="w-full rounded-2xl border-2 border-slate-200 p-3 text-center text-xl font-black tracking-widest focus:border-turq-400 focus:outline-none"
              />
            </label>

            {error && <p className="text-sm font-bold text-rose-600">{error}</p>}

            <button
              type="submit"
              disabled={connecting}
              className="touch-target w-full rounded-2xl bg-turq-500 py-3.5 text-lg font-black text-white shadow-lg hover:bg-turq-600 disabled:opacity-60"
            >
              {connecting ? 'جاري الاتصال بالغرفة... ⏳' : 'دخول المسابقة 🚀'}
            </button>
          </form>
        ) : session?.phase === 'lobby' ? (
          <div className="my-8 text-center">
            <p className="animate-bounce text-4xl">⏳</p>
            <p className="mt-3 text-xl font-black text-turq-900">أهلاً يا {name}!</p>
            <p className="mt-1 font-bold text-slate-600">
              تم انضمام جهازك للغرفة ({activeCodeRef.current || roomCode}) بنجاح. انتظر بدء المسابقة من المعلم...
            </p>
          </div>
        ) : session?.phase === 'podium' ? (
          <div className="my-6 space-y-4 text-center">
            <p className="text-5xl">🏆</p>
            <h3 className="text-2xl font-black text-turq-900">انتهت المسابقة!</h3>
            <p className="text-lg font-black text-brand-orange">
              مركزك: {myRank > 0 ? `#${myRank}` : '—'} • نقاطك: {me?.score ?? 0}
            </p>
            {ranked.length > 0 && (
              <div className="rounded-2xl border border-turq-200 bg-turq-50/50 p-3 text-right text-sm">
                <p className="mb-2 text-center font-black text-turq-900">الأوائل الثلاثة</p>
                {ranked.slice(0, 3).map((r, idx) => (
                  <div key={r.id} className="flex justify-between py-1 font-bold">
                    <span>
                      {idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉'} {r.name}
                    </span>
                    <span className="text-amber-700">{r.score} نقطة</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : session?.currentQuestion ? (
          <div className="mt-4 space-y-4">
            <div className="flex items-center justify-between text-sm font-black">
              <span className="text-turq-800">
                السؤال {session.currentQuestion.index + 1} / {session.currentQuestion.total}
              </span>
              <span
                className={`rounded-full px-3 py-1 ${
                  timeLeftSec <= 5 && session.phase === 'question'
                    ? 'bg-rose-100 text-rose-700 animate-pulse'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                ⏱️ {timeLeftSec} ث
              </span>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-emerald-900">
                {me?.score ?? 0} نقطة
              </span>
            </div>

            <p className="rounded-2xl bg-turq-50 p-4 text-center text-lg font-black text-turq-950">
              {session.currentQuestion.question}
            </p>

            <div className="space-y-2">
              {session.currentQuestion.options.map((opt, idx) => {
                const letter = idx === 0 ? 'أ' : idx === 1 ? 'ب' : 'ج';
                const alreadySent = submittedQIdx === session.currentQuestion?.index;
                const isMine = me?.lastChoiceIndex === idx;
                const isReveal = session.phase === 'reveal';
                const isCorrect = idx === session.currentQuestion?.correctIndex;

                let cls = 'border-slate-200 bg-slate-50 text-slate-900 hover:border-turq-400';
                if (isReveal) {
                  cls = isCorrect
                    ? 'border-brand-green bg-emerald-100 text-emerald-950'
                    : isMine
                      ? 'border-rose-400 bg-rose-100 text-rose-900'
                      : 'border-slate-200 bg-slate-50 opacity-50';
                } else if (isMine) {
                  cls = 'border-brand-blue bg-sky-100 text-sky-950';
                }

                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={alreadySent || session.phase !== 'question'}
                    onClick={() => handleAnswer(idx)}
                    className={`touch-target flex w-full items-center gap-3 rounded-2xl border-2 p-3.5 text-right text-base font-black transition ${cls}`}
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white shadow-sm">
                      {letter}
                    </span>
                    <span className="flex-1">{opt}</span>
                  </button>
                );
              })}
            </div>

            {me && me.lastStatus !== 'waiting' && (
              <p className="rounded-xl bg-slate-100 p-2.5 text-center text-sm font-black text-turq-900">
                {me.lastStatus === 'correct'
                  ? `⚡ إجابة صحيحة! حصلت على +${me.lastPoints} نقطة`
                  : me.lastStatus === 'timeout'
                    ? '⏱️ انتهى الوقت دون إجابة (خطأ)'
                    : '✗ إجابة خاطئة، حظًا أوفر في السؤال التالي!'}
              </p>
            )}
          </div>
        ) : (
          <p className="py-8 text-center font-bold text-slate-500">جاري الاتصال بجلسة المعلم...</p>
        )}
      </div>
    </div>
  );
};
