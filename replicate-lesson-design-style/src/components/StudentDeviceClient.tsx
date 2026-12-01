import React, { useEffect, useRef, useState } from 'react';
import {
  DeviceChannelMessage,
  LiveDeviceSession,
  loadDeviceSession,
  openDevicesChannel,
} from '../utils/devicesChannel';
import { playTone } from './SoundConfetti';

interface StudentDeviceClientProps {
  onClose: () => void;
}

export const StudentDeviceClient: React.FC<StudentDeviceClientProps> = ({ onClose }) => {
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState(() => loadDeviceSession()?.roomCode || '');
  const [playerId] = useState(() => `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const [joined, setJoined] = useState(false);
  const [session, setSession] = useState<LiveDeviceSession | null>(() => loadDeviceSession());
  const [error, setError] = useState('');
  const [timeLeftSec, setTimeLeftSec] = useState(0);
  const [submittedQIdx, setSubmittedQIdx] = useState<number | null>(null);

  const channelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    const ch = openDevicesChannel();
    channelRef.current = ch;

    const handleSync = (next: LiveDeviceSession | null) => {
      if (!next) return;
      setSession(next);
    };

    const onMsg = (ev: MessageEvent<DeviceChannelMessage>) => {
      if (ev.data?.type === 'SYNC_STATE') {
        handleSync(ev.data.session);
      }
    };

    const onStorage = () => {
      handleSync(loadDeviceSession());
    };

    ch?.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);

    const poll = setInterval(() => {
      handleSync(loadDeviceSession());
    }, 600);

    return () => {
      ch?.removeEventListener('message', onMsg);
      ch?.close();
      window.removeEventListener('storage', onStorage);
      clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    const q = session?.currentQuestion;
    if (!q || session?.phase !== 'question') {
      setTimeLeftSec(0);
      return;
    }
    const tick = () => {
      const elapsed = Date.now() - q.startedAt;
      const rem = Math.max(0, Math.ceil((q.durationSec * 1000 - elapsed) / 1000));
      setTimeLeftSec(rem);
    };
    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [session?.phase, session?.currentQuestion]);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedCode = roomCode.trim();
    if (trimmedName.length < 2) {
      setError('فضلاً اكتب اسمك.');
      return;
    }
    const latest = loadDeviceSession();
    if (!latest || latest.roomCode !== trimmedCode) {
      setError('تأكد من رمز الغرفة الظاهر في لوحة المعلم.');
      return;
    }
    setError('');
    setJoined(true);
    channelRef.current?.postMessage({
      type: 'JOIN_PLAYER',
      roomCode: trimmedCode,
      playerId,
      name: trimmedName,
    } satisfies DeviceChannelMessage);
    playTone('success', true);
  };

  const handleAnswer = (idx: number) => {
    if (!session?.currentQuestion || session.phase !== 'question') return;
    if (submittedQIdx === session.currentQuestion.index) return;

    setSubmittedQIdx(session.currentQuestion.index);
    channelRef.current?.postMessage({
      type: 'SUBMIT_ANSWER',
      roomCode: session.roomCode,
      playerId,
      questionIndex: session.currentQuestion.index,
      choiceIndex: idx,
      submittedAt: Date.now(),
    } satisfies DeviceChannelMessage);
    playTone('click', true);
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
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-100 px-3 py-1.5 text-sm font-black text-slate-700 hover:bg-slate-200"
          >
            إغلاق ✕
          </button>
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
              <span className="mb-1 block text-sm font-black text-slate-700">رمز الغرفة (من شاشة المعلم)</span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value)}
                placeholder="مثال: 2481"
                className="w-full rounded-2xl border-2 border-slate-200 p-3 text-center text-xl font-black tracking-widest focus:border-turq-400 focus:outline-none"
              />
            </label>

            {error && <p className="text-sm font-bold text-rose-600">{error}</p>}

            <button
              type="submit"
              className="touch-target w-full rounded-2xl bg-turq-500 py-3.5 text-lg font-black text-white shadow-lg hover:bg-turq-600"
            >
              دخول المسابقة 🚀
            </button>
          </form>
        ) : session?.phase === 'lobby' ? (
          <div className="my-8 text-center">
            <p className="text-4xl animate-bounce">⏳</p>
            <p className="mt-3 text-xl font-black text-turq-900">أهلاً يا {name}!</p>
            <p className="mt-1 font-bold text-slate-600">
              تم انضمام جهازك بنجاح. انتظر بدء المسابقة من المعلم...
            </p>
          </div>
        ) : session?.phase === 'podium' ? (
          <div className="my-6 text-center space-y-3">
            <p className="text-5xl">🏆</p>
            <h3 className="text-2xl font-black text-turq-900">انتهت المسابقة!</h3>
            <p className="text-lg font-black text-brand-orange">
              مركزك: {myRank > 0 ? `#${myRank}` : '—'} • نقاطك: {me?.score ?? 0}
            </p>
          </div>
        ) : session?.currentQuestion ? (
          <div className="mt-4 space-y-4">
            <div className="flex items-center justify-between text-sm font-black">
              <span className="text-turq-800">
                السؤال {session.currentQuestion.index + 1} / {session.currentQuestion.total}
              </span>
              <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-900">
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
