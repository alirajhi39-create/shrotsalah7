import React, { useState } from 'react';
import { StudentRecord } from '../types';
import { decodeProgressCode } from '../utils/classSync';

interface RestoreProgressProps {
  records: StudentRecord[];
  onRestore: (record: StudentRecord) => void;
  onClose: () => void;
}

export const RestoreProgress: React.FC<RestoreProgressProps> = ({ records, onRestore, onClose }) => {
  const [mode, setMode] = useState<'name' | 'code'>('name');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [matches, setMatches] = useState<StudentRecord[]>([]);

  const searchByName = (e: React.FormEvent) => {
    e.preventDefault();
    const term = name.trim();
    if (term.length < 2) {
      setError('اكتب اسمك كما سجلته سابقًا.');
      return;
    }
    const normalized = term.replace(/\s+/g, ' ').toLowerCase();
    const found = records.filter((r) =>
      r.name.replace(/\s+/g, ' ').toLowerCase().includes(normalized)
    );
    setMatches(found);
    setError(
      found.length === 0
        ? 'لم نجد سجلًا بهذا الاسم في هذا الجهاز أو ضمن سجلات الفصل المتصلة. استخدم رمز التقدم إن كان لديك.'
        : ''
    );
  };

  const restoreByCode = (e: React.FormEvent) => {
    e.preventDefault();
    const record = decodeProgressCode(code);
    if (!record) {
      setError('رمز التقدم غير صالح. تأكد من نسخه كاملًا.');
      return;
    }
    onRestore(record);
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl animate-pop">
        <div className="flex items-start justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-xl font-black text-turq-900">🔎 استعادة تقدمي</h2>
            <p className="mt-1 text-xs font-bold text-slate-500">
              لا تعِد الدرس من البداية! استعد محطاتك ونجومك السابقة.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-100 px-3 py-1.5 text-sm font-black text-slate-700 hover:bg-slate-200"
          >
            إغلاق ✕
          </button>
        </div>

        <div className="mt-4 flex gap-2 rounded-2xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('name');
              setError('');
            }}
            className={`flex-1 rounded-xl px-3 py-2 text-sm font-black ${
              mode === 'name' ? 'bg-turq-500 text-white shadow' : 'text-slate-700'
            }`}
          >
            بالاسم
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('code');
              setError('');
            }}
            className={`flex-1 rounded-xl px-3 py-2 text-sm font-black ${
              mode === 'code' ? 'bg-turq-500 text-white shadow' : 'text-slate-700'
            }`}
          >
            برمز التقدم
          </button>
        </div>

        {mode === 'name' ? (
          <form onSubmit={searchByName} className="mt-4 space-y-3">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="اكتب اسمك الذي درست به سابقًا"
              className="w-full rounded-2xl border-2 border-slate-200 p-3 text-base font-bold focus:border-turq-400 focus:outline-none"
            />
            {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
            {matches.length > 0 && (
              <div className="space-y-2">
                {matches.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onRestore(r)}
                    className="flex w-full items-center justify-between rounded-2xl border-2 border-emerald-200 bg-emerald-50 p-3 text-right transition hover:bg-emerald-100"
                  >
                    <div>
                      <p className="font-black text-turq-900">{r.name}</p>
                      <p className="text-xs font-bold text-slate-600">
                        {r.section} • {r.completedStations.length} / 12 محطة
                      </p>
                    </div>
                    <span className="rounded-xl bg-white px-3 py-1.5 text-sm font-black text-amber-700">
                      {r.totalStars} ⭐ استعادة
                    </span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="submit"
              className="w-full rounded-2xl bg-turq-500 py-3 text-base font-black text-white shadow hover:bg-turq-600"
            >
              ابحث عن سجلي
            </button>
            <p className="text-center text-[11px] font-bold text-slate-400">
              ابحث بالاسم إن كنت درست على نفس الجهاز أو ضمن سجلات الفصل المتصلة.
            </p>
          </form>
        ) : (
          <form onSubmit={restoreByCode} className="mt-4 space-y-3">
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={4}
              placeholder="الصق رمز التقدم الذي نسخه لك المعلم..."
              className="w-full rounded-2xl border-2 border-slate-200 p-3 text-xs font-bold focus:border-turq-400 focus:outline-none"
            />
            {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
            <button
              type="submit"
              className="w-full rounded-2xl bg-turq-500 py-3 text-base font-black text-white shadow hover:bg-turq-600"
            >
              استعادة التقدم
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
