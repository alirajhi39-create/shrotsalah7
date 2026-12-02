import React, { useState } from 'react';
import { ClassSection, StudentRecord } from '../types';
import { decodeProgressCode, encodeProgressCode, normalizeName } from '../utils/classSync';
import { DevicesCompetition } from './DevicesCompetition';
import { SmartboardCompetition } from './SmartboardCompetition';

interface TeacherDashboardProps {
  records: StudentRecord[];
  onClose: () => void;
  onClearRecords: () => void;
  onUpdateRecord: (id: string, name: string, section: ClassSection) => void;
  onImportRecord: (record: StudentRecord) => void;
  onRequestSync: () => void;
  syncOnline: boolean;
  penEnabled: boolean;
  onTogglePen: () => void;
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  records,
  onClose,
  onClearRecords,
  onUpdateRecord,
  onImportRecord,
  onRequestSync,
  syncOnline,
  penEnabled,
  onTogglePen,
}) => {
  const [pin, setPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinError, setPinError] = useState('');
  const [activeTab, setActiveTab] = useState<'records' | 'competition' | 'devices'>('records');
  const [filter, setFilter] = useState<'all' | ClassSection>('all');
  const [importCode, setImportCode] = useState('');
  const [importMessage, setImportMessage] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [importMode, setImportMode] = useState<'name' | 'code'>('name');
  const [importName, setImportName] = useState('');
  const [importSection, setImportSection] = useState<ClassSection>('الثالث (أ)');
  const [searchedName, setSearchedName] = useState('');
  const [showCreateOption, setShowCreateOption] = useState(false);

  const nameMatches = searchedName
    ? records
        .filter((r) => normalizeName(r.name).includes(normalizeName(searchedName)))
        .sort((a, b) => b.totalStars - a.totalStars)
    : [];

  const handleSearchByName = (e: React.FormEvent) => {
    e.preventDefault();
    const term = importName.trim();
    if (term.length < 2) {
      setImportMessage('اكتب اسم الطالب (حرفان على الأقل) للبحث.');
      return;
    }
    setSearchedName(term);
    setShowCreateOption(true);
    setImportMessage('');
    onRequestSync();
  };

  const importFoundRecord = (rec: StudentRecord) => {
    onImportRecord(rec);
    setImportMessage(
      `تمت إضافة الطالب "${rec.name}" إلى السجل (${rec.completedStations.length} / ١٢ محطة • ${rec.totalStars} نجمة).`
    );
  };

  const createRecordByName = () => {
    const name = importName.trim();
    if (name.length < 2) return;
    const now = new Date().toISOString();
    const rec: StudentRecord = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      section: importSection,
      currentStation: 1,
      completedStations: [],
      stationScores: {},
      totalStars: 0,
      startedAt: now,
      updatedAt: now,
    };
    onImportRecord(rec);
    setImportMessage(
      `تم إنشاء سجل جديد للطالب "${name}" (لم يُكمل أي محطة بعد — سيُحدَّث تلقائيًا عند دراسته).`
    );
  };

  const handleCopyCode = async (rec: StudentRecord) => {
    const code = encodeProgressCode(rec);
    try {
      await navigator.clipboard.writeText(code);
      setImportMessage(`تم نسخ رمز تقدم الطالب: ${rec.name}`);
    } catch {
      window.prompt('انسخ رمز تقدم الطالب:', code);
    }
  };

  const handleImport = (e: React.FormEvent) => {
    e.preventDefault();
    const rec = decodeProgressCode(importCode);
    if (!rec) {
      setImportMessage('الرمز غير صالح. تأكد من نسخه كاملًا.');
      return;
    }
    onImportRecord(rec);
    setImportCode('');
    setImportMessage(`تمت إضافة/تحديث سجل الطالب: ${rec.name}`);
  };

  // Student inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSection, setEditSection] = useState<ClassSection>('الثالث (أ)');

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.trim() === '139613') {
      setUnlocked(true);
      setPinError('');
    } else {
      setPinError('كلمة المرور غير صحيحة، حاول مرة أخرى.');
    }
  };

  const startEditStudent = (rec: StudentRecord) => {
    setEditingId(rec.id);
    setEditName(rec.name);
    setEditSection(rec.section);
  };

  const saveEditStudent = (id: string) => {
    const trimmed = editName.trim();
    if (trimmed.length >= 2) {
      onUpdateRecord(id, trimmed, editSection);
    }
    setEditingId(null);
  };

  const filtered = filter === 'all' ? records : records.filter((r) => r.section === filter);
  const completedCount = filtered.filter((r) => r.completedStations.length === 12).length;
  const avgStars =
    filtered.length > 0
      ? Math.round(filtered.reduce((acc, r) => acc + r.totalStars, 0) / filtered.length)
      : 0;
  const todayStr = new Date().toLocaleDateString('ar-SA');

  const handlePrintPdf = () => {
    window.print();
  };

  return (
    <div className="teacher-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm print:static print:block print:bg-white print:p-0 print:backdrop-blur-none">
      <div
        className={`teacher-print-sheet max-h-[92vh] w-full overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl animate-pop print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:p-4 print:shadow-none ${
          activeTab === 'records' ? 'max-w-4xl' : 'max-w-6xl'
        }`}
      >
        {/* Screen Header */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-turq-100 text-2xl">
              👨‍🏫
            </span>
            <div>
              <h2 className="text-xl font-black text-turq-900">بوابة المعلم – الدرس (٢)</h2>
              <p className="text-xs font-bold text-slate-500">
                المعلم: علي عبدالله راجحي — مدرسة العروس الابتدائية
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {unlocked && (
              <div className="flex flex-wrap rounded-2xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('records')}
                  className={`rounded-xl px-3 py-2 text-xs font-black transition sm:px-4 sm:text-sm ${
                    activeTab === 'records'
                      ? 'bg-turq-500 text-white shadow'
                      : 'text-slate-700 hover:text-turq-900'
                  }`}
                >
                  📊 سجل الطلاب
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('competition')}
                  className={`rounded-xl px-3 py-2 text-xs font-black transition sm:px-4 sm:text-sm ${
                    activeTab === 'competition'
                      ? 'bg-brand-orange text-white shadow'
                      : 'text-slate-700 hover:text-turq-900'
                  }`}
                >
                  🏆 مسابقة السبورة
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('devices')}
                  className={`rounded-xl px-3 py-2 text-xs font-black transition sm:px-4 sm:text-sm ${
                    activeTab === 'devices'
                      ? 'bg-brand-blue text-white shadow'
                      : 'text-slate-700 hover:text-turq-900'
                  }`}
                >
                  📱 مسابقة الأجهزة
                </button>
              </div>
            )}

            {unlocked && (
              <button
                type="button"
                onClick={onTogglePen}
                aria-pressed={penEnabled}
                title={
                  penEnabled
                    ? 'إيقاف وإخفاء شريط أدوات القلم عن العرض'
                    : 'إظهار شريط أدوات القلم في العرض'
                }
                className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2 text-xs font-black transition sm:text-sm ${
                  penEnabled
                    ? 'border-turq-300 bg-turq-50 text-turq-900 hover:bg-turq-100'
                    : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'
                }`}
              >
                <span>✏️</span>
                <span className="hidden sm:inline">أدوات القلم</span>
                <span
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                    penEnabled ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`absolute h-4 w-4 rounded-full bg-white shadow transition-all ${
                      penEnabled ? 'left-0.5' : 'left-4'
                    }`}
                  />
                </span>
                <span className={penEnabled ? 'text-emerald-700' : 'text-slate-500'}>
                  {penEnabled ? 'مفعّلة' : 'مخفية'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-100 px-3 py-2 text-sm font-black text-slate-700 hover:bg-slate-200"
            >
              إغلاق ✕
            </button>
          </div>
        </div>

        {/* Formal Print-Only Header */}
        <div className="hidden border-b-2 border-turq-600 pb-4 text-center print:block">
          <p className="text-sm font-bold text-slate-600">
            المملكة العربية السعودية • مدرسة العروس الابتدائية • الدراسات الإسلامية (الفقه)
          </p>
          <h1 className="mt-1 text-2xl font-black text-turq-900">
            تقرير متابعة إنجاز الطلاب – درس: شروط الصلاة (٢)
          </h1>
          <div className="mt-2 flex justify-center gap-6 text-xs font-bold text-slate-700">
            <span>المعلم: علي عبدالله راجحي</span>
            <span>النطاق: {filter === 'all' ? 'جميع الفصول' : filter}</span>
            <span>تاريخ التقرير: {todayStr}</span>
          </div>
        </div>

        {unlocked && !penEnabled && (
          <div className="no-print mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
            <span>🙈 شريط أدوات القلم مخفي حاليًا عن شاشة العرض.</span>
            <button
              type="button"
              onClick={onTogglePen}
              className="rounded-lg bg-turq-500 px-3 py-1 text-xs font-black text-white hover:bg-turq-600"
            >
              إظهار الأدوات
            </button>
          </div>
        )}

        {!unlocked ? (
          <form onSubmit={handleUnlock} className="no-print mx-auto my-8 max-w-sm space-y-4 text-center">
            <p className="font-bold text-slate-700">أدخل كلمة المرور للدخول إلى لوحة المعلم</p>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                if (pinError) setPinError('');
              }}
              placeholder="أدخل كلمة المرور"
              className="w-full rounded-2xl border-2 border-slate-200 p-3 text-center text-xl font-black tracking-widest focus:border-turq-400 focus:outline-none"
            />
            {pinError && <p className="text-sm font-bold text-rose-600">{pinError}</p>}
            <button
              type="submit"
              className="w-full rounded-2xl bg-turq-500 py-3 font-black text-white shadow transition hover:bg-turq-600"
            >
              دخول
            </button>
          </form>
        ) : activeTab === 'competition' ? (
          <div className="mt-5">
            <SmartboardCompetition />
          </div>
        ) : activeTab === 'devices' ? (
          <div className="mt-5">
            <DevicesCompetition studentRecords={records} />
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="grid gap-3 sm:grid-cols-3 print:grid-cols-3">
              <div className="rounded-2xl bg-turq-50 p-4 print:border print:border-turq-200">
                <p className="text-xs font-bold text-turq-700">إجمالي الطلاب</p>
                <p className="text-2xl font-black text-turq-900">{filtered.length}</p>
              </div>
              <div className="rounded-2xl bg-emerald-50 p-4 print:border print:border-emerald-200">
                <p className="text-xs font-bold text-emerald-700">أكملوا الـ ١٢ محطة</p>
                <p className="text-2xl font-black text-emerald-900">{completedCount}</p>
              </div>
              <div className="rounded-2xl bg-amber-50 p-4 print:border print:border-amber-200">
                <p className="text-xs font-bold text-amber-700">متوسط النجوم</p>
                <p className="text-2xl font-black text-amber-900">{avgStars} ⭐</p>
              </div>
            </div>

            <div className="no-print flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {(['all', 'الثالث (أ)', 'الثالث (ب)'] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setFilter(sec)}
                    className={`rounded-xl px-3 py-1.5 text-sm font-bold ${
                      filter === sec
                        ? 'bg-turq-500 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {sec === 'all' ? 'جميع الفصول' : sec}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handlePrintPdf}
                  className="rounded-xl bg-brand-blue px-4 py-2 text-xs font-black text-white shadow transition hover:opacity-95 sm:text-sm"
                >
                  🖨️ طباعة / حفظ PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowImport((v) => !v)}
                  className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-black text-amber-900 hover:bg-amber-200"
                >
                  📥 استيراد رمز تقدم
                </button>
                {records.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearRecords}
                    className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-black text-rose-700 hover:bg-rose-100"
                  >
                    🗑️ مسح السجل المحلي
                  </button>
                )}
              </div>
            </div>

            {/* Live sync + import panel */}
            <div className="no-print rounded-2xl border-2 border-turq-200 bg-turq-50/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-turq-900">
                  🔄 سجل الطلاب يُجمع تلقائيًا من هذا الجهاز ومن أجهزة الطلاب المتصلة بالإنترنت
                  (عند بدء الدرس أو إكمال أي محطة).
                </p>
                <span
                  className={`rounded-full px-3 py-1 text-[11px] font-black ${
                    syncOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {syncOnline ? '🟢 المزامنة المباشرة متصلة' : '🟡 جاري الاتصال بالمزامنة...'}
                </span>
              </div>

              {showImport && (
                <div className="mt-3 space-y-2">
                  <div className="flex gap-1 rounded-xl bg-white p-1">
                    <button
                      type="button"
                      onClick={() => setImportMode('name')}
                      className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-black transition ${
                        importMode === 'name'
                          ? 'bg-turq-500 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      🔤 الاستيراد بالاسم
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('code')}
                      className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-black transition ${
                        importMode === 'code'
                          ? 'bg-turq-500 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      🔑 برمز التقدم
                    </button>
                  </div>

                  {importMode === 'name' ? (
                    <div className="space-y-2">
                      <form onSubmit={handleSearchByName} className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={importName}
                          onChange={(e) => {
                            setImportName(e.target.value);
                            if (importMessage) setImportMessage('');
                          }}
                          placeholder="اكتب اسم الطالب الذي بدأ الدرس أو أكمله..."
                          className="min-w-[200px] flex-1 rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-sm font-bold focus:border-turq-400 focus:outline-none"
                        />
                        <select
                          value={importSection}
                          onChange={(e) => setImportSection(e.target.value as ClassSection)}
                          className="rounded-xl border-2 border-slate-200 bg-white px-2 py-2 text-xs font-bold"
                          title="الفصل (عند إنشاء سجل جديد)"
                        >
                          <option value="الثالث (أ)">الثالث (أ)</option>
                          <option value="الثالث (ب)">الثالث (ب)</option>
                        </select>
                        <button
                          type="submit"
                          className="rounded-xl bg-turq-500 px-4 py-2 text-xs font-black text-white hover:bg-turq-600"
                        >
                          🔎 بحث
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onRequestSync();
                            setImportMessage('تم طلب تحديث السجلات من أجهزة الطلاب المتصلة...');
                          }}
                          className="rounded-xl bg-sky-100 px-3 py-2 text-xs font-black text-sky-900 hover:bg-sky-200"
                          title="مزامنة فورية لسجلات الطلاب من أجهزتهم"
                        >
                          🔄 تحديث السجلات
                        </button>
                      </form>

                      {searchedName && (
                        <div className="space-y-1.5">
                          {nameMatches.length > 0 ? (
                            nameMatches.map((r) => (
                              <div
                                key={r.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2"
                              >
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-black text-turq-900">{r.name}</p>
                                  <p className="text-[11px] font-bold text-slate-500">
                                    {r.section} • {r.completedStations.length} / ١٢ محطة • {r.totalStars} ⭐
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-black text-emerald-700">
                                    {r.completedStations.length === 12
                                      ? 'أكمل الدرس'
                                      : r.completedStations.length > 0
                                        ? 'بدأ الدرس'
                                        : 'لم يبدأ'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => importFoundRecord(r)}
                                    className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-black text-white hover:bg-emerald-600"
                                  >
                                    إضافة للسجل
                                  </button>
                                </div>
                              </div>
                            ))
                          ) : (
                            <p className="rounded-xl bg-white px-3 py-2 text-[11px] font-bold text-slate-600">
                              لا يوجد سجل محفوظ بعد بهذا الاسم. اضغط «تحديث السجلات» بعد أن يفتح الطالب
                              الموقع على جهازه، أو أنشئ سجلًا جديدًا من الزر أدناه.
                            </p>
                          )}

                          {showCreateOption && nameMatches.length === 0 && (
                            <button
                              type="button"
                              onClick={createRecordByName}
                              className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-black text-amber-900 hover:bg-amber-200"
                            >
                              ➕ إنشاء سجل جديد بالاسم «{searchedName}» والبدء من المحطة ١
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleImport} className="space-y-2">
                      <textarea
                        value={importCode}
                        onChange={(e) => setImportCode(e.target.value)}
                        rows={3}
                        placeholder="الصق رمز تقدم الطالب الذي نسخته من جهازه..."
                        className="w-full rounded-xl border-2 border-slate-200 bg-white p-2.5 text-xs font-bold focus:border-turq-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="rounded-xl bg-turq-500 px-4 py-2 text-xs font-black text-white hover:bg-turq-600"
                      >
                        إضافة السجل
                      </button>
                    </form>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowImport(false)}
                    className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
                  >
                    إخفاء لوحة الاستيراد
                  </button>
                </div>
              )}

              {importMessage && (
                <p className="mt-2 rounded-xl bg-white px-3 py-1.5 text-[11px] font-black text-turq-900">
                  {importMessage}
                </p>
              )}
            </div>

            {filtered.length === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-slate-200 p-8 text-center font-bold text-slate-500">
                لا يوجد طلاب مسجلون في هذا الفصل بعد. سيظهر الطلاب تلقائيًا بمجرد بدء الدرس أو
                إكمال أي محطة على أجهزتهم المتصلة!
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 print:overflow-visible">
                <table className="w-full text-right text-sm">
                  <thead className="bg-slate-50 font-black text-slate-700">
                    <tr>
                      <th className="p-3">#</th>
                      <th className="p-3">اسم الطالب</th>
                      <th className="p-3">الفصل</th>
                      <th className="p-3">المحطات المكتملة</th>
                      <th className="p-3">النجوم</th>
                      <th className="p-3">الحالة</th>
                      <th className="no-print p-3">تعديل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((rec, idx) => {
                      const isEditing = editingId === rec.id;
                      return (
                        <tr key={rec.id} className="border-t border-slate-100">
                          <td className="p-3 font-bold text-slate-500">{idx + 1}</td>
                          <td className="p-3 font-black text-turq-900">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="w-full min-w-[140px] rounded-lg border-2 border-turq-400 px-2 py-1 text-sm font-black focus:outline-none"
                              />
                            ) : (
                              rec.name
                            )}
                          </td>
                          <td className="p-3 font-bold text-slate-600">
                            {isEditing ? (
                              <select
                                value={editSection}
                                onChange={(e) => setEditSection(e.target.value as ClassSection)}
                                className="rounded-lg border-2 border-turq-400 bg-white px-2 py-1 text-xs font-bold"
                              >
                                <option value="الثالث (أ)">الثالث (أ)</option>
                                <option value="الثالث (ب)">الثالث (ب)</option>
                              </select>
                            ) : (
                              rec.section
                            )}
                          </td>
                          <td className="p-3 font-bold">{rec.completedStations.length} / 12</td>
                          <td className="p-3 font-black text-amber-600">{rec.totalStars} ⭐</td>
                          <td className="p-3">
                            {rec.completedStations.length === 12 ? (
                              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-800">
                                بطل الدرس 🏆
                              </span>
                            ) : (
                              <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-black text-sky-800">
                                محطة {rec.currentStation}
                              </span>
                            )}
                          </td>
                          <td className="no-print p-3">
                            {isEditing ? (
                              <div className="flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => saveEditStudent(rec.id)}
                                  className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-black text-white hover:bg-emerald-600"
                                >
                                  حفظ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  className="rounded-lg bg-slate-200 px-2 py-1 text-xs font-bold text-slate-700"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={() => startEditStudent(rec)}
                                  className="rounded-lg bg-turq-50 px-2.5 py-1 text-xs font-black text-turq-800 hover:bg-turq-100"
                                >
                                  ✏️ تعديل
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopyCode(rec)}
                                  className="rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-black text-amber-800 hover:bg-amber-100"
                                  title="نسخ رمز تقدم الطالب لاستعادته على جهاز آخر"
                                >
                                  🔑 رمز
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Formal Print-Only Footer */}
            <div className="hidden justify-between border-t border-slate-300 pt-4 text-xs font-bold text-slate-700 print:flex">
              <span>توقيع المعلم: علي عبدالله راجحي</span>
              <span>إدارة مدرسة العروس الابتدائية</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
