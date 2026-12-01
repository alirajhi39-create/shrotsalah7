import { safeGetStorage, safeSetStorage } from './storage';

export const DEVICES_CHANNEL_NAME = 'shrotsalsh2_devices_quiz_v1';
export const DEVICES_SESSION_KEY = 'shrotsalsh2_devices_session_v1';
export const DEVICES_ROOM_CODE_KEY = 'shrotsalsh2_devices_room_code_v1';

export interface DevicePlayer {
  id: string;
  name: string;
  score: number;
  correctCount: number;
  totalResponseMs: number;
  lastPoints: number | null;
  lastStatus: 'waiting' | 'correct' | 'wrong' | 'timeout';
  lastChoiceIndex: number | null;
}

export interface LiveQuestionPayload {
  index: number;
  total: number;
  category: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  durationSec: number;
  startedAt: number;
}

export interface LiveDeviceSession {
  roomCode: string;
  phase: 'lobby' | 'question' | 'reveal' | 'podium';
  durationSec: number;
  currentQuestion: LiveQuestionPayload | null;
  players: DevicePlayer[];
  updatedAt: number;
}

export type DeviceChannelMessage =
  | { type: 'SYNC_STATE'; session: LiveDeviceSession }
  | { type: 'REQUEST_SYNC'; roomCode: string }
  | { type: 'JOIN_PLAYER'; roomCode: string; playerId: string; name: string }
  | {
      type: 'SUBMIT_ANSWER';
      roomCode: string;
      playerId: string;
      questionIndex: number;
      choiceIndex: number;
      submittedAt: number;
    };

export function normalizeDigits(input: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const extArabicIndic = '۰۱۲۳۴۵۶۷۸۹';
  return input
    .trim()
    .split('')
    .map((ch) => {
      const aIdx = arabicIndic.indexOf(ch);
      if (aIdx >= 0) return String(aIdx);
      const pIdx = extArabicIndic.indexOf(ch);
      if (pIdx >= 0) return String(pIdx);
      return ch;
    })
    .join('');
}

export function getRoomStateTopic(roomCode: string): string {
  return `shrotsalsh2/v1/room/${roomCode}/state`;
}

export function getRoomInTopic(roomCode: string): string {
  return `shrotsalsh2/v1/room/${roomCode}/in`;
}

export function calculateSpeedPoints(elapsedMs: number, durationSec: number, isCorrect: boolean): number {
  if (!isCorrect) return 0;
  const totalMs = Math.max(1000, durationSec * 1000);
  const clamped = Math.min(totalMs, Math.max(0, elapsedMs));
  const speedRatio = (totalMs - clamped) / totalMs; // 1.0 (fastest) -> 0.0 (slowest)
  return Math.round(500 + 500 * speedRatio); // 1000 down to 500 pts
}

export function saveDeviceSession(session: LiveDeviceSession): void {
  safeSetStorage(DEVICES_SESSION_KEY, JSON.stringify(session));
}

export function loadDeviceSession(): LiveDeviceSession | null {
  try {
    const raw = safeGetStorage(DEVICES_SESSION_KEY);
    return raw ? (JSON.parse(raw) as LiveDeviceSession) : null;
  } catch {
    return null;
  }
}

export function openDevicesChannel(): BroadcastChannel | null {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      return new BroadcastChannel(DEVICES_CHANNEL_NAME);
    }
  } catch {
    // Fallback to MQTT / storage
  }
  return null;
}
