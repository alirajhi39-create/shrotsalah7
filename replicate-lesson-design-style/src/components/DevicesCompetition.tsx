import React, { useCallback, useEffect, useRef, useState } from 'react';
import { COMPETITION_QUESTIONS, CompetitionQuestion } from '../data/lessonData';
import { StudentRecord } from '../types';
import {
  calculateSpeedPoints,
  DeviceChannelMessage,
  DevicePlayer,
  DEVICES_ROOM_CODE_KEY,
  getRoomInTopic,
  getRoomStateTopic,
  LiveDeviceSession,
  LiveQuestionPayload,
  openDevicesChannel,
  saveDeviceSession,
} from '../utils/devicesChannel';
import { createSimpleMqttClient, SimpleMqttClient } from '../utils/mqttLight';
import { shuffleArray, shuffleOptionsWithCorrect } from '../utils/shuffle';
import { safeGetStorage, safeSetStorage } from '../utils/storage';
import { ConfettiBurst, playTone } from './SoundConfetti';

interface DevicesCompetitionProps {
  studentRecords: StudentRecord[];
}

function buildMixedQuestions(count = 10): CompetitionQuestion[] {
  return shuffleArray(COMPETITION_QUESTIONS)
    .slice(0, Math.min(count, COMPETITION_QUESTIONS.length))
    .map((q) => {
      const mixed = shuffleOptionsWithCorrect(q.options, q.correctIndex);
      return { ...q, options: mixed.options, correctIndex: mixed.correctIndex };
    });
}

function makeRoomCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export const DevicesCompetition: React.FC<DevicesCompetitionProps> = ({ studentRecords }) => {
  const [roomCode, setRoomCode] = useState<string>(() => {
    const saved = safeGetStorage(DEVICES_ROOM_CODE_KEY);
    if (saved && /^\d{4}$/.test(saved)) return saved;
    const code = makeRoomCode();
    safeSetStorage(DEVICES_ROOM_CODE_KEY, code);
    return code;
  });

  const [phase, setPhase] = useState<'lobby' | 'question' | 'reveal' | 'podium'>('lobby');
  const [durationSec, setDurationSec] = useState<10 | 15 | 20 | 30>(15);
  const [questionCount, setQuestionCount] = useState<number>(8);
  const [questions, setQuestions] = useState<CompetitionQuestion[]>(() => buildMixedQuestions(8));
  const [qIdx, setQIdx] = useState(0);
  const [questionStartedAt, setQuestionStartedAt] = useState<number>(Date.now());
  const [timeLeftMs, setTimeLeftMs] = useState<number>(15000);
  const [revealCountdown, setRevealCountdown] = useState<number>(3);
  const [soundOn, setSoundOn] = useState(true);
  const [confetti, setConfetti] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [mqttOnline, setMqttOnline] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<null | 'restart' | 'clear'>(null);

  const [newPlayerName, setNewPlayerName] = useState('');
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [editPlayerName, setEditPlayerName] = useState('');

  // No default dummy names: starts empty until real devices/students join
  const [players, setPlayers] = useState<DevicePlayer[]>([]);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const mqttRef = useRef<SimpleMqttClient | null>(null);
  const advanceLockRef = useRef(false);
  const latestSessionRef = useRef<LiveDeviceSession | null>(null);

  const currentQuestionPayload: LiveQuestionPayload | null =
    phase === 'question' || phase === 'reveal'
      ? {
          index: qIdx,
          total: questions.length,
          category: questions[qIdx].category,
          question: questions[qIdx].question,
          options: questions[qIdx].options,
          correctIndex: questions[qIdx].correctIndex,
          explanation: questions[qIdx].explanation,
          durationSec,
          startedAt: questionStartedAt,
        }
      : null;

  const publishSession = useCallback((session: LiveDeviceSession) => {
    latestSessionRef.current = session;
    saveDeviceSession(session);
    channelRef.current?.postMessage({
      type: 'SYNC_STATE',
      session,
    } satisfies DeviceChannelMessage);
    mqttRef.current?.publish(
      getRoomStateTopic(session.roomCode),
      JSON.stringify({ type: 'SYNC_STATE', session } satisfies DeviceChannelMessage),
      true
    );
  }, []);

  // Broadcast live session state to any joined student tabs or remote devices
  useEffect(() => {
    const session: LiveDeviceSession = {
      roomCode,
      phase,
      durationSec,
      currentQuestion: currentQuestionPayload,
      players,
      updatedAt: Date.now(),
    };
    publishSession(session);
  }, [roomCode, phase, durationSec, players, qIdx, questionStartedAt, questions, publishSession]);

  const submitAnswerForPlayer = useCallback(
    (playerId: string, choiceIndex: number, submittedAt = Date.now()) => {
      if (phase !== 'question') return;
      const q = questions[qIdx];
      if (!q) return;

      setPlayers((prev) => {
        const target = prev.find((p) => p.id === playerId);
        if (!target || target.lastStatus !== 'waiting') return prev;

        const elapsedMs = Math.max(0, submittedAt - questionStartedAt);
        const isCorrect = choiceIndex === q.correctIndex;
        const pts = calculateSpeedPoints(elapsedMs, durationSec, isCorrect);
        playTone(isCorrect ? 'success' : 'error', soundOn);

        return prev.map((p) =>
          p.id === playerId
            ? {
                ...p,
                score: p.score + pts,
                correctCount: p.correctCount + (isCorrect ? 1 : 0),
                totalResponseMs: p.totalResponseMs + Math.min(durationSec * 1000, elapsedMs),
                lastPoints: pts,
                lastStatus: isCorrect ? 'correct' : 'wrong',
                lastChoiceIndex: choiceIndex,
              }
            : p
        );
      });
    },
    [phase, questions, qIdx, questionStartedAt, durationSec, soundOn]
  );

  const handleIncomingMessage = useCallback(
    (msg: DeviceChannelMessage) => {
      if (!msg || msg.type === 'SYNC_STATE' || msg.roomCode !== roomCode) return;

      if (msg.type === 'REQUEST_SYNC') {
        if (latestSessionRef.current) {
          publishSession({ ...latestSessionRef.current, updatedAt: Date.now() });
        }
      } else if (msg.type === 'JOIN_PLAYER') {
        setPlayers((prev) => {
          if (prev.some((p) => p.id === msg.playerId)) return prev;
          playTone('click', soundOn);
          return [
            ...prev,
            {
              id: msg.playerId,
              name: msg.name,
              score: 0,
              correctCount: 0,
              totalResponseMs: 0,
              lastPoints: null,
              lastStatus: 'waiting',
              lastChoiceIndex: null,
            },
          ];
        });
      } else if (msg.type === 'SUBMIT_ANSWER') {
        if (msg.questionIndex === qIdx) {
          submitAnswerForPlayer(msg.playerId, msg.choiceIndex, msg.submittedAt);
        }
      }
    },
    [roomCode, qIdx, soundOn, submitAnswerForPlayer, publishSession]
  );

  const incomingHandlerRef = useRef(handleIncomingMessage);
  incomingHandlerRef.current = handleIncomingMessage;

  // Connect BroadcastChannel + MQTT over WebSocket for cross-device sync
  useEffect(() => {
    const ch = openDevicesChannel();
    channelRef.current = ch;
    const onBcMsg = (ev: MessageEvent<DeviceChannelMessage>) => {
      incomingHandlerRef.current(ev.data);
    };
    ch?.addEventListener('message', onBcMsg);

    const mqtt = createSimpleMqttClient();
    mqttRef.current = mqtt;
    mqtt.onStatus((ok) => setMqttOnline(ok));
    mqtt.subscribe(getRoomInTopic(roomCode));
    mqtt.onMessage((_topic, payload) => {
      try {
        const parsed = JSON.parse(payload) as DeviceChannelMessage;
        incomingHandlerRef.current(parsed);
      } catch {
        // ignore malformed packets
      }
    });

    if (latestSessionRef.current) {
      mqtt.publish(
        getRoomStateTopic(roomCode),
        JSON.stringify({ type: 'SYNC_STATE', session: latestSessionRef.current }),
        true
      );
    }

    return () => {
      ch?.removeEventListener('message', onBcMsg);
      ch?.close();
      channelRef.current = null;
      mqtt.close();
      mqttRef.current = null;
    };
  }, [roomCode]);

  // Move to reveal phase (mark waiting players as timeout/wrong)
  const triggerReveal = useCallback(
    (dueToTimeout: boolean) => {
      if (advanceLockRef.current) return;
      advanceLockRef.current = true;

      if (dueToTimeout) {
        playTone('error', soundOn);
      }

      setPlayers((prev) =>
        prev.map((p) =>
          p.lastStatus === 'waiting'
            ? {
                ...p,
                totalResponseMs: p.totalResponseMs + durationSec * 1000,
                lastPoints: 0,
                lastStatus: 'timeout',
                lastChoiceIndex: null,
              }
            : p
        )
      );
      setRevealCountdown(3);
      setPhase('reveal');
    },
    [durationSec, soundOn]
  );

  // High-precision countdown timer during question phase with per-second audio tick
  const lastBeepSecRef = useRef<number>(-1);
  useEffect(() => {
    if (phase !== 'question') {
      lastBeepSecRef.current = -1;
      return;
    }
    advanceLockRef.current = false;
    lastBeepSecRef.current = durationSec;

    const interval = setInterval(() => {
      const elapsed = Date.now() - questionStartedAt;
      const rem = Math.max(0, durationSec * 1000 - elapsed);
      setTimeLeftMs(rem);
      const sec = Math.ceil(rem / 1000);
      if (sec > 0 && sec !== lastBeepSecRef.current) {
        lastBeepSecRef.current = sec;
        playTone(sec <= 5 ? 'urgentTick' : 'tick', soundOn);
      }
      if (rem <= 0) {
        clearInterval(interval);
        triggerReveal(true);
      }
    }, 100);

    return () => clearInterval(interval);
  }, [phase, questionStartedAt, durationSec, triggerReveal, soundOn]);

  // Auto-reveal immediately when ALL students have answered
  useEffect(() => {
    if (phase !== 'question' || players.length === 0) return;
    const allAnswered = players.every((p) => p.lastStatus !== 'waiting');
    if (allAnswered) {
      const t = setTimeout(() => triggerReveal(false), 350);
      return () => clearTimeout(t);
    }
  }, [phase, players, triggerReveal]);

  // Auto-advance from reveal -> next question (or podium)
  useEffect(() => {
    if (phase !== 'reveal') return;
    const t = setInterval(() => {
      setRevealCountdown((c) => {
        if (c <= 1) {
          clearInterval(t);
          if (qIdx + 1 < questions.length) {
            const nextIndex = qIdx + 1;
            setQIdx(nextIndex);
            setPlayers((prev) =>
              prev.map((p) => ({
                ...p,
                lastPoints: null,
                lastStatus: 'waiting',
                lastChoiceIndex: null,
              }))
            );
            setQuestionStartedAt(Date.now());
            setTimeLeftMs(durationSec * 1000);
            setPhase('question');
          } else {
            setPhase('podium');
            setConfetti(true);
            playTone('win', soundOn);
            setTimeout(() => setConfetti(false), 3500);
          }
          return 0;
        }
        return c - 1;
      });
    }, 900);

    return () => clearInterval(t);
  }, [phase, qIdx, questions.length, durationSec, soundOn]);

  const regenerateRoomCode = () => {
    const nextCode = makeRoomCode();
    safeSetStorage(DEVICES_ROOM_CODE_KEY, nextCode);
    setRoomCode(nextCode);
    setPlayers([]);
    setPhase('lobby');
    playTone('click', soundOn);
  };

  const startCompetition = () => {
    if (players.length === 0) return;
    const freshQuestions = buildMixedQuestions(questionCount);
    setQuestions(freshQuestions);
    setQIdx(0);
    setPlayers((prev) =>
      prev.map((p) => ({
        ...p,
        score: 0,
        correctCount: 0,
        totalResponseMs: 0,
        lastPoints: null,
        lastStatus: 'waiting',
        lastChoiceIndex: null,
      }))
    );
    setQuestionStartedAt(Date.now());
    setTimeLeftMs(durationSec * 1000);
    setPhase('question');
    setPendingConfirm(null);
    playTone('click', soundOn);
  };

  const restartCompetition = () => {
    if (players.length === 0) return;
    startCompetition();
    playTone('win', soundOn);
  };

  const clearAllPlayers = () => {
    setPlayers([]);
    setPhase('lobby');
    setQIdx(0);
    setQuestions(buildMixedQuestions(questionCount));
    setQuestionStartedAt(Date.now());
    setTimeLeftMs(durationSec * 1000);
    setPendingConfirm(null);
    playTone('click', soundOn);
  };

  const handleAddPlayer = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlayerName.trim();
    if (!trimmed) return;
    setPlayers((prev) => [
      ...prev,
      {
        id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: trimmed,
        score: 0,
        correctCount: 0,
        totalResponseMs: 0,
        lastPoints: null,
        lastStatus: 'waiting',
        lastChoiceIndex: null,
      },
    ]);
    setNewPlayerName('');
    playTone('click', soundOn);
  };

  const handleImportStudents = () => {
    if (studentRecords.length === 0) return;
    setPlayers(
      studentRecords.map((s) => ({
        id: `stu-${s.id}`,
        name: s.name,
        score: 0,
        correctCount: 0,
        totalResponseMs: 0,
        lastPoints: null,
        lastStatus: 'waiting',
        lastChoiceIndex: null,
      }))
    );
    playTone('success', soundOn);
  };

  const handleRemovePlayer = (id: string) => {
    setPlayers((prev) => prev.filter((p) => p.id !== id));
    playTone('click', soundOn);
  };

  const saveRenamePlayer = (id: string) => {
    const trimmed = editPlayerName.trim();
    if (trimmed) {
      setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, name: trimmed } : p)));
    }
    setEditingPlayerId(null);
  };

  const ranked = [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.totalResponseMs - b.totalResponseMs;
  });

  const timeLeftSec = Math.ceil(timeLeftMs / 1000);
  const timerPct = Math.round((timeLeftMs / (durationSec * 1000)) * 100);
  const answeredCount = players.filter((p) => p.lastStatus !== 'waiting').length;

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-slate-50 p-4 sm:p-6'
          : 'space-y-5'
      }
    >
      <ConfettiBurst active={confetti} />

      {/* Top Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-turq-200 bg-turq-50/80 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-xl bg-white px-4 py-1.5 text-base font-black text-turq-900 shadow-sm">
            📱 رمز الغرفة: <span className="text-xl tracking-widest text-brand-orange">{roomCode}</span>
          </span>
          <button
            type="button"
            onClick={regenerateRoomCode}
            className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-100"
            title="توليد رمز غرفة جديد"
          >
            🔄 رمز جديد
          </button>
          <span
            className={`rounded-xl px-3 py-1.5 text-xs font-black ${
              mqttOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}
          >
            {mqttOnline ? '🟢 بث الأجهزة متصل' : '🟡 جاري ربط البث...'}
          </span>
          {phase !== 'lobby' && (
            <button
              type="button"
              onClick={() => setPhase('lobby')}
              className="rounded-xl bg-white px-3 py-1.5 text-xs font-black text-slate-700 shadow-sm hover:bg-slate-100"
            >
              ⚙️ العودة للإعداد
            </button>
          )}
          <button
            type="button"
            disabled={players.length === 0}
            onClick={() => setPendingConfirm('restart')}
            className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-black text-white shadow-sm hover:bg-emerald-600 disabled:opacity-40"
            title="بدء جولة جديدة من السؤال الأول مع تصفير النقاط"
          >
            🔄 بدء المسابقة من جديد
          </button>
          <button
            type="button"
            disabled={players.length === 0}
            onClick={() => setPendingConfirm('clear')}
            className="rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-black text-white shadow-sm hover:bg-rose-600 disabled:opacity-40"
            title="حذف جميع أسماء الطلاب/الأجهزة من المسابقة"
          >
            🧹 مسح أسماء الطلاب
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSoundOn((v) => !v)}
            className="rounded-xl bg-white px-3 py-1.5 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-100"
          >
            {soundOn ? '🔊 الصوت' : '🔇 صامت'}
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            className="rounded-xl bg-turq-600 px-4 py-1.5 text-sm font-black text-white shadow transition hover:bg-turq-700"
          >
            {fullscreen ? '↙️ تصغير' : '🖥️ ملء شاشة السبورة'}
          </button>
        </div>
      </div>

      {/* Confirmation bar for restart / clear */}
      {pendingConfirm && (
        <div className="animate-pop flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3.5">
          <p className="text-sm font-black text-amber-950">
            {pendingConfirm === 'restart'
              ? 'هل تريد بدء المسابقة من جديد؟ سيتم تصفير النقاط والبدء من السؤال الأول (مع الاحتفاظ بأسماء الطلاب).'
              : 'هل تريد مسح جميع أسماء الطلاب/الأجهزة؟ سيتم إفراغ قائمة المشاركين ويمكنهم الانضمام من جديد بنفس رمز الغرفة.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={pendingConfirm === 'restart' ? restartCompetition : clearAllPlayers}
              className={`rounded-xl px-5 py-2 text-sm font-black text-white shadow ${
                pendingConfirm === 'restart'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {pendingConfirm === 'restart' ? 'نعم، ابدأ من جديد' : 'نعم، امسح الأسماء'}
            </button>
            <button
              type="button"
              onClick={() => setPendingConfirm(null)}
              className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-100"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* PHASE 1: LOBBY */}
      {phase === 'lobby' && (
        <div className="space-y-5 animate-fadeup">
          <div className="grid gap-4 rounded-3xl border-2 border-turq-200 bg-white p-5 shadow-sm md:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-lg font-black text-turq-900">⚙️ إعدادات مسابقة الأجهزة السريعة</h3>
              <p className="text-xs font-bold leading-relaxed text-slate-600">
                • تُخلط الأسئلة والإجابات عشوائيًا في كل جولة.<br />
                • تزيد النقاط كلما أسرع الطالب في الإجابة الصحيحة (من ٥٠٠ إلى ١٠٠٠ نقطة).<br />
                • ينتقل السؤال تلقائيًا فور إجابة جميع الطلاب أو عند انتهاء المؤقت (ويُحسب من لم يجب خطأ).
              </p>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <label className="block">
                  <span className="mb-1 block text-xs font-black text-slate-700">⏱️ مؤقت كل سؤال</span>
                  <select
                    value={durationSec}
                    onChange={(e) => setDurationSec(Number(e.target.value) as 10 | 15 | 20 | 30)}
                    className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 p-2.5 text-sm font-black text-slate-800"
                  >
                    <option value={10}>١٠ ثوانٍ</option>
                    <option value={15}>١٥ ثانية</option>
                    <option value={20}>٢٠ ثانية</option>
                    <option value={30}>٣٠ ثانية</option>
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-black text-slate-700">❓ عدد الأسئلة</span>
                  <select
                    value={questionCount}
                    onChange={(e) => setQuestionCount(Number(e.target.value))}
                    className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 p-2.5 text-sm font-black text-slate-800"
                  >
                    <option value={5}>٥ أسئلة</option>
                    <option value={8}>٨ أسئلة</option>
                    <option value={12}>١٢ سؤالًا</option>
                    <option value={COMPETITION_QUESTIONS.length}>
                      كل الأسئلة ({COMPETITION_QUESTIONS.length})
                    </option>
                  </select>
                </label>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-black text-turq-900">
                  👥 الأجهزة المنضمّة ({players.length})
                </h3>
                {studentRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={handleImportStudents}
                    className="rounded-xl bg-sky-100 px-3 py-1.5 text-xs font-black text-sky-900 hover:bg-sky-200"
                  >
                    📥 استيراد طلاب السجل ({studentRecords.length})
                  </button>
                )}
              </div>

              <form onSubmit={handleAddPlayer} className="flex gap-2">
                <input
                  type="text"
                  value={newPlayerName}
                  onChange={(e) => setNewPlayerName(e.target.value)}
                  placeholder="إضافة طالب يدويًا (اختياري)..."
                  maxLength={28}
                  className="flex-1 rounded-xl border-2 border-slate-200 px-3 py-2 text-sm font-bold focus:border-turq-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-black text-white hover:bg-emerald-600"
                >
                  ➕ إضافة
                </button>
              </form>

              <div className="rounded-2xl border border-turq-200 bg-turq-50 p-3 text-xs font-bold text-turq-900">
                📲 للانضمام من أجهزة الطلاب: يفتح الطالب الموقع ويضغط على <b>«📱 مسابقة الأجهزة»</b> ثم يكتب اسمه ويدخل رمز الغرفة:{' '}
                <span className="rounded bg-white px-2 py-0.5 text-sm font-black text-brand-orange">
                  {roomCode}
                </span>
              </div>
            </div>
          </div>

          {/* Registered Players List */}
          <div className="rounded-3xl border-2 border-slate-100 bg-white p-5 shadow-sm">
            {players.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-3xl">⏳</p>
                <p className="mt-2 text-lg font-black text-turq-900">
                  بانتظار انضمام الطلاب من أجهزتهم برمز الغرفة ({roomCode})...
                </p>
                <p className="mt-1 text-xs font-bold text-slate-500">
                  سيظهر اسم كل طالب هنا تلقائيًا فور دخوله، أو يمكنك إضافة الأسماء يدويًا أعلاه.
                </p>
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {players.map((p, i) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border-2 border-turq-100 bg-turq-50/40 p-3"
                  >
                    {editingPlayerId === p.id ? (
                      <div className="flex flex-1 items-center gap-1.5">
                        <input
                          type="text"
                          value={editPlayerName}
                          onChange={(e) => setEditPlayerName(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border-2 border-turq-400 bg-white px-2 py-1 text-sm font-black"
                        />
                        <button
                          type="button"
                          onClick={() => saveRenamePlayer(p.id)}
                          className="rounded-lg bg-emerald-500 px-2 py-1 text-xs font-black text-white"
                        >
                          حفظ
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-turq-500 text-xs font-black text-white">
                            {i + 1}
                          </span>
                          <span className="truncate font-black text-turq-900">{p.name}</span>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPlayerId(p.id);
                              setEditPlayerName(p.name);
                            }}
                            className="rounded-lg bg-white px-2 py-1 text-xs font-bold text-turq-800 shadow-sm hover:bg-turq-100"
                            title="تعديل الاسم"
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemovePlayer(p.id)}
                            className="rounded-lg bg-rose-50 px-2 py-1 text-xs font-black text-rose-600 hover:bg-rose-100"
                            title="حذف"
                          >
                            ✕
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={players.length === 0}
                onClick={startCompetition}
                className="touch-target rounded-2xl bg-gradient-to-l from-turq-500 to-brand-blue px-10 py-4 text-xl font-black text-white shadow-xl transition hover:scale-105 disabled:cursor-not-allowed disabled:opacity-40"
              >
                🚀 ابدأ مسابقة الأجهزة الآن!
              </button>
              <button
                type="button"
                disabled={players.length === 0}
                onClick={() => setPendingConfirm('restart')}
                className="touch-target rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-5 py-3 text-base font-black text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-40"
              >
                🔄 بدء من جديد (تصفير النقاط)
              </button>
              <button
                type="button"
                disabled={players.length === 0}
                onClick={() => setPendingConfirm('clear')}
                className="touch-target rounded-2xl border-2 border-rose-300 bg-rose-50 px-5 py-3 text-base font-black text-rose-700 transition hover:bg-rose-100 disabled:opacity-40"
              >
                🧹 مسح أسماء الطلاب
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PHASE 2 & 3: LIVE QUESTION & AUTO REVEAL */}
      {(phase === 'question' || phase === 'reveal') && questions[qIdx] && (
        <div className="space-y-5 animate-fadeup">
          {/* Timer & Progress Banner */}
          <div className="rounded-3xl border-2 border-turq-300 bg-white p-5 shadow-md">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-turq-100 px-4 py-1 text-sm font-black text-turq-900">
                  {questions[qIdx].category}
                </span>
                <span className="text-sm font-black text-slate-600">
                  السؤال {qIdx + 1} من {questions.length}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-black text-sky-900">
                  أجاب: {answeredCount} / {players.length}
                </span>
                <span
                  className={`rounded-full px-4 py-1.5 text-lg font-black ${
                    phase === 'reveal'
                      ? 'bg-emerald-100 text-emerald-900'
                      : timeLeftSec <= 5
                        ? 'bg-rose-100 text-rose-700 animate-pulse'
                        : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {phase === 'reveal'
                    ? `⏭️ التالي خلال ${revealCountdown}...`
                    : `⏱️ ${timeLeftSec} ثانية`}
                </span>
              </div>
            </div>

            {/* Smooth Timer Bar */}
            <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full transition-all duration-100 ${
                  timerPct > 40 ? 'bg-turq-500' : timerPct > 20 ? 'bg-amber-500' : 'bg-rose-500'
                }`}
                style={{ width: `${phase === 'reveal' ? 0 : timerPct}%` }}
              />
            </div>

            <h3 className="mt-5 text-center text-2xl leading-relaxed font-black text-slate-900 sm:text-4xl">
              {questions[qIdx].question}
            </h3>

            {/* Choices Legend */}
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              {questions[qIdx].options.map((opt, idx) => {
                const isRight = idx === questions[qIdx].correctIndex;
                const letter = idx === 0 ? 'أ' : idx === 1 ? 'ب' : 'ج';
                return (
                  <div
                    key={opt}
                    className={`flex items-center gap-3 rounded-2xl border-2 p-3.5 text-base font-black transition sm:text-lg ${
                      phase === 'reveal'
                        ? isRight
                          ? 'border-brand-green bg-emerald-100 text-emerald-950 shadow-md'
                          : 'border-slate-200 bg-slate-50 text-slate-400 opacity-60'
                        : 'border-turq-200 bg-turq-50/60 text-turq-950'
                    }`}
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white font-black text-turq-900 shadow-sm">
                      {letter}
                    </span>
                    <span className="flex-1">{opt}</span>
                    {phase === 'reveal' && isRight && <span>✅</span>}
                  </div>
                );
              })}
            </div>

            {phase === 'reveal' && (
              <div className="animate-pop mt-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-3 text-center">
                <p className="font-black text-emerald-900">
                  💡 {questions[qIdx].explanation} — <span className="text-turq-800">جاري الانتقال تلقائيًا...</span>
                </p>
              </div>
            )}
          </div>

          {/* Live Player Status Cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {players.map((p) => {
              const statusBadge =
                p.lastStatus === 'waiting'
                  ? '⏳ بانتظار الإجابة'
                  : p.lastStatus === 'correct'
                    ? `✅ صحيح (+${p.lastPoints})`
                    : p.lastStatus === 'timeout'
                      ? '⏱️ انتهى الوقت (خطأ 0)'
                      : '✗ خطأ (0)';

              const cardStyle =
                p.lastStatus === 'waiting'
                  ? 'border-slate-200 bg-white'
                  : p.lastStatus === 'correct'
                    ? 'border-emerald-400 bg-emerald-50/70'
                    : 'border-rose-300 bg-rose-50/70';

              return (
                <div key={p.id} className={`rounded-2xl border-2 p-3.5 shadow-sm transition ${cardStyle}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-base font-black text-slate-900">📱 {p.name}</span>
                    <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-black text-amber-900">
                      {p.score} نقطة
                    </span>
                  </div>

                  <p className="mt-1 text-xs font-black text-slate-600">{statusBadge}</p>

                  {/* Also supports quick tap on board if needed */}
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                    {questions[qIdx].options.map((_, idx) => {
                      const letter = idx === 0 ? 'أ' : idx === 1 ? 'ب' : 'ج';
                      const pickedThis = p.lastChoiceIndex === idx;
                      return (
                        <button
                          key={letter}
                          type="button"
                          disabled={phase !== 'question' || p.lastStatus !== 'waiting'}
                          onClick={() => submitAnswerForPlayer(p.id, idx)}
                          className={`rounded-xl border-2 py-2 text-sm font-black transition ${
                            pickedThis
                              ? p.lastStatus === 'correct'
                                ? 'border-brand-green bg-emerald-500 text-white'
                                : 'border-rose-500 bg-rose-500 text-white'
                              : 'border-turq-200 bg-turq-50 text-turq-900 hover:bg-turq-500 hover:text-white disabled:opacity-40'
                          }`}
                        >
                          {letter}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* PHASE 4: TOP 3 WINNERS PODIUM */}
      {phase === 'podium' && (
        <div className="space-y-6 animate-pop">
          <div className="rounded-3xl border-4 border-amber-300 bg-gradient-to-br from-amber-50 via-white to-turq-50 p-6 text-center shadow-xl sm:p-8">
            <h3 className="text-3xl font-black text-turq-900 sm:text-4xl">
              🏆 منصة التتويج — الثلاثة الأوائل 🏆
            </h3>
            <p className="mt-1 text-sm font-bold text-slate-600">
              الترتيب حسب إجمالي نقاط السرعة والدقة في الإجابة!
            </p>

            {/* 3-Step Olympic Podium */}
            <div className="mx-auto mt-8 grid max-w-3xl grid-cols-3 items-end gap-3 sm:gap-5">
              {/* 2nd Place */}
              <div className="flex flex-col items-center">
                {ranked[1] ? (
                  <>
                    <span className="text-3xl sm:text-4xl">🥈</span>
                    <p className="mt-1 max-w-full truncate text-base font-black text-slate-800 sm:text-xl">
                      {ranked[1].name}
                    </p>
                    <p className="text-sm font-black text-sky-700">{ranked[1].score} نقطة</p>
                    <p className="text-[11px] font-bold text-slate-500">
                      {ranked[1].correctCount}/{questions.length} صحيح
                    </p>
                    <div className="mt-2 flex h-28 w-full items-center justify-center rounded-t-2xl border-2 border-slate-300 bg-gradient-to-t from-slate-300 to-slate-100 text-3xl font-black text-slate-700 shadow-inner sm:h-32">
                      ٢
                    </div>
                  </>
                ) : (
                  <div className="h-24 w-full" />
                )}
              </div>

              {/* 1st Place */}
              <div className="flex flex-col items-center">
                {ranked[0] && (
                  <>
                    <span className="animate-bounce text-4xl sm:text-5xl">👑</span>
                    <p className="mt-1 max-w-full truncate text-lg font-black text-turq-900 sm:text-2xl">
                      {ranked[0].name}
                    </p>
                    <p className="text-base font-black text-amber-600 sm:text-lg">
                      {ranked[0].score} نقطة
                    </p>
                    <p className="text-xs font-bold text-slate-600">
                      {ranked[0].correctCount}/{questions.length} صحيح
                    </p>
                    <div className="mt-2 flex h-36 w-full items-center justify-center rounded-t-2xl border-2 border-amber-400 bg-gradient-to-t from-amber-400 to-amber-200 text-4xl font-black text-amber-950 shadow-lg sm:h-44">
                      🥇 ١
                    </div>
                  </>
                )}
              </div>

              {/* 3rd Place */}
              <div className="flex flex-col items-center">
                {ranked[2] ? (
                  <>
                    <span className="text-3xl sm:text-4xl">🥉</span>
                    <p className="mt-1 max-w-full truncate text-base font-black text-slate-800 sm:text-xl">
                      {ranked[2].name}
                    </p>
                    <p className="text-sm font-black text-orange-700">{ranked[2].score} نقطة</p>
                    <p className="text-[11px] font-bold text-slate-500">
                      {ranked[2].correctCount}/{questions.length} صحيح
                    </p>
                    <div className="mt-2 flex h-20 w-full items-center justify-center rounded-t-2xl border-2 border-orange-300 bg-gradient-to-t from-orange-300 to-orange-100 text-3xl font-black text-orange-900 shadow-inner sm:h-24">
                      ٣
                    </div>
                  </>
                ) : (
                  <div className="h-20 w-full" />
                )}
              </div>
            </div>

            {/* Full Leaderboard */}
            <div className="mx-auto mt-6 max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white text-right">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 font-black text-slate-700">
                  <tr>
                    <th className="p-3">المركز</th>
                    <th className="p-3">الطالب / الجهاز</th>
                    <th className="p-3">الإجابات الصحيحة</th>
                    <th className="p-3">متوسط السرعة</th>
                    <th className="p-3">النقاط</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((r, idx) => {
                    const avgSec =
                      questions.length > 0
                        ? (r.totalResponseMs / questions.length / 1000).toFixed(1)
                        : '0.0';
                    return (
                      <tr key={r.id} className="border-t border-slate-100">
                        <td className="p-3 font-black">
                          {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                        </td>
                        <td className="p-3 font-black text-turq-900">{r.name}</td>
                        <td className="p-3 font-bold">
                          {r.correctCount} / {questions.length}
                        </td>
                        <td className="p-3 font-bold text-slate-600">{avgSec} ث</td>
                        <td className="p-3 font-black text-amber-600">{r.score}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={startCompetition}
                className="rounded-2xl bg-turq-500 px-6 py-3 text-lg font-black text-white shadow hover:bg-turq-600"
              >
                🔀 جولة جديدة بأسئلة وإجابات مخلوطة
              </button>
              <button
                type="button"
                onClick={() => setPhase('lobby')}
                className="rounded-2xl border-2 border-turq-300 bg-white px-6 py-3 text-lg font-black text-turq-900 hover:bg-turq-50"
              >
                ⚙️ تعديل الأجهزة / الأسماء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
