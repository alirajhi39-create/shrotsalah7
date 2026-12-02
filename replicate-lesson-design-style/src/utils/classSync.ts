import { ClassSection, StudentRecord } from '../types';

export const CLASS_ROOT = 'shrotsalsh2/v1/class/all';
export const studentRecordTopic = (id: string) => `${CLASS_ROOT}/student/${id}`;
export const studentTopicWildcard = `${CLASS_ROOT}/student/+`;
export const CLASS_REQUEST_TOPIC = `${CLASS_ROOT}/request`;
export const CLASS_BC_NAME = 'shrotsalsh2_class_progress_v1';

export interface ClassProgressMessage {
  type: 'STUDENT_PROGRESS';
  record: StudentRecord;
}

export interface ClassRequestMessage {
  type: 'REQUEST_CLASS';
}

export type ClassSyncMessage = ClassProgressMessage | ClassRequestMessage;

export function encodeProgressCode(record: StudentRecord): string {
  try {
    const json = JSON.stringify(record);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    return btoa(binary);
  } catch {
    return '';
  }
}

export function decodeProgressCode(code: string): StudentRecord | null {
  try {
    const cleaned = code.replace(/\s+/g, '');
    const binary = atob(cleaned);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as StudentRecord;
    if (parsed && parsed.id && parsed.name && typeof parsed.totalStars === 'number') {
      return parsed;
    }
  } catch {
    // ignore malformed codes
  }
  return null;
}

const SECTION_ORDER: ClassSection[] = ['الثالث (أ)', 'الثالث (ب)'];

export function normalizeName(name: string): string {
  return name
    .trim()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function mergeStudentRecords(
  current: StudentRecord[],
  incoming: StudentRecord
): StudentRecord[] {
  if (!incoming || !incoming.id || !incoming.name) return current;

  const idx = current.findIndex(
    (r) =>
      r.id === incoming.id ||
      (normalizeName(r.name) === normalizeName(incoming.name) && r.section === incoming.section)
  );

  if (idx < 0) {
    return [incoming, ...current];
  }

  const existing = current[idx];
  const completed = Array.from(
    new Set([...(existing.completedStations || []), ...(incoming.completedStations || [])])
  ).sort((a, b) => a - b);

  const stationScores: Record<number, number> = { ...(existing.stationScores || {}) };
  Object.entries(incoming.stationScores || {}).forEach(([key, value]) => {
    const k = Number(key);
    stationScores[k] = Math.max(stationScores[k] || 0, value || 0);
  });

  const totalStars = Object.values(stationScores).reduce((a, b) => a + b, 0);
  const latest =
    new Date(incoming.updatedAt || 0).getTime() >= new Date(existing.updatedAt || 0).getTime()
      ? incoming
      : existing;

  const merged: StudentRecord = {
    ...existing,
    name: latest.name || existing.name,
    section: SECTION_ORDER.includes(latest.section) ? latest.section : existing.section,
    currentStation: Math.max(existing.currentStation || 1, incoming.currentStation || 1),
    completedStations: completed,
    stationScores,
    totalStars,
    startedAt: existing.startedAt || incoming.startedAt,
    updatedAt: new Date().toISOString(),
  };

  const next = [...current];
  next[idx] = merged;
  return next;
}
