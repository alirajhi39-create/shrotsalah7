import React, { useEffect, useRef, useState } from 'react';

interface StrokePoint {
  x: number;
  y: number;
}

interface Stroke {
  points: StrokePoint[];
  color: string;
  size: number;
  isHighlighter: boolean;
  isEraser: boolean;
  isLine?: boolean;
}

const PEN_COLORS = [
  { id: 'red', hex: '#e11d48', label: 'أحمر' },
  { id: 'blue', hex: '#1e6fd9', label: 'أزرق' },
  { id: 'teal', hex: '#178b8b', label: 'تركوازي' },
  { id: 'green', hex: '#16a34a', label: 'أخضر' },
  { id: 'orange', hex: '#ea580c', label: 'برتقالي' },
  { id: 'dark', hex: '#0f172a', label: 'أسود' },
];

export const WhiteboardPen: React.FC = () => {
  const [toolsVisible, setToolsVisible] = useState(false);
  const [drawActive, setDrawActive] = useState(false);
  const [toolMode, setToolMode] = useState<'pen' | 'line' | 'highlighter' | 'eraser'>('pen');
  const [snapStraightAxis, setSnapStraightAxis] = useState(false);
  const [color, setColor] = useState('#e11d48');
  const [size, setSize] = useState<number>(4);
  const [strokes, setStrokes] = useState<Stroke[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);

  const redrawAll = (list: Stroke[], activeStroke: Stroke | null = null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const drawOne = (s: Stroke) => {
      if (s.points.length === 0) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (s.isEraser) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
        ctx.lineWidth = s.size * 4 * dpr;
      } else if (s.isHighlighter) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size * 3.5 * dpr;
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size * dpr;
      }

      ctx.beginPath();
      if (s.points.length === 1) {
        ctx.arc(s.points[0].x * dpr, s.points[0].y * dpr, (ctx.lineWidth || 4) / 2, 0, Math.PI * 2);
        ctx.fillStyle = s.isEraser ? 'rgba(0,0,0,1)' : s.color;
        ctx.fill();
      } else if (s.isLine) {
        const start = s.points[0];
        const end = s.points[s.points.length - 1];
        ctx.moveTo(start.x * dpr, start.y * dpr);
        ctx.lineTo(end.x * dpr, end.y * dpr);
        ctx.stroke();
      } else {
        ctx.moveTo(s.points[0].x * dpr, s.points[0].y * dpr);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x * dpr, s.points[i].y * dpr);
        }
        ctx.stroke();
      }
      ctx.restore();
    };

    list.forEach(drawOne);
    if (activeStroke) drawOne(activeStroke);
  };

  useEffect(() => {
    const resize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      redrawAll(strokes, currentStrokeRef.current);
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [strokes]);

  useEffect(() => {
    redrawAll(strokes, currentStrokeRef.current);
  }, [strokes]);

  const computeLineEnd = (start: StrokePoint, rawEnd: StrokePoint, forceSnap: boolean): StrokePoint => {
    if (!forceSnap && !snapStraightAxis) return rawEnd;
    const dx = rawEnd.x - start.x;
    const dy = rawEnd.y - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX > absY * 2) {
      return { x: rawEnd.x, y: start.y }; // horizontal
    }
    if (absY > absX * 2) {
      return { x: start.x, y: rawEnd.y }; // vertical
    }
    // 45 deg diagonal
    const d = Math.max(absX, absY);
    return {
      x: start.x + Math.sign(dx || 1) * d,
      y: start.y + Math.sign(dy || 1) * d,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawActive) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const isStraight = toolMode === 'line' || e.shiftKey;
    currentStrokeRef.current = {
      points: [{ x: e.clientX, y: e.clientY }],
      color,
      size,
      isHighlighter: toolMode === 'highlighter',
      isEraser: toolMode === 'eraser',
      isLine: isStraight && toolMode !== 'eraser',
    };
    redrawAll(strokes, currentStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawActive || !isDrawingRef.current || !currentStrokeRef.current) return;
    const stroke = currentStrokeRef.current;
    const rawPt = { x: e.clientX, y: e.clientY };

    if (stroke.isLine || (e.shiftKey && !stroke.isEraser)) {
      stroke.isLine = true;
      const start = stroke.points[0];
      const end = computeLineEnd(start, rawPt, e.shiftKey);
      stroke.points = [start, end];
    } else {
      stroke.points.push(rawPt);
    }
    redrawAll(strokes, stroke);
  };

  const finishStroke = () => {
    if (!isDrawingRef.current || !currentStrokeRef.current) return;
    isDrawingRef.current = false;
    const finished = currentStrokeRef.current;
    currentStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  };

  const handleUndo = () => {
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setStrokes([]);
  };

  const openAndActivate = () => {
    setToolsVisible(true);
    setDrawActive(true);
  };

  const hideTools = () => {
    setToolsVisible(false);
    setDrawActive(false);
  };

  return (
    <>
      {/* Transparent Drawing Canvas Overlay */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        className={`no-print fixed inset-0 z-[70] touch-none ${
          drawActive ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
        }`}
      />

      {/* Floating Toggle Button / Toolbar */}
      <div className="no-print fixed bottom-4 left-4 z-[80] flex flex-col items-start gap-2">
        {!toolsVisible ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openAndActivate}
              className="flex items-center gap-2 rounded-2xl border-2 border-turq-300 bg-white/95 px-4 py-2.5 text-sm font-black text-turq-900 shadow-xl backdrop-blur transition hover:scale-105 hover:bg-turq-50"
              title="إظهار أدوات القلم والكتابة على العرض"
            >
              <span>✏️</span>
              <span>قلم العرض</span>
            </button>
            {strokes.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="rounded-2xl border-2 border-rose-200 bg-white/95 px-3 py-2.5 text-xs font-black text-rose-700 shadow-lg hover:bg-rose-50"
                title="مسح الكتابة من الشاشة"
              >
                🗑️ مسح
              </button>
            )}
          </div>
        ) : (
          <div className="animate-pop flex max-w-[94vw] flex-wrap items-center gap-2 rounded-3xl border-2 border-turq-300 bg-white/95 p-2.5 shadow-2xl backdrop-blur">
            {/* Pause/Resume drawing so teacher can click buttons underneath */}
            <button
              type="button"
              onClick={() => setDrawActive((v) => !v)}
              className={`rounded-2xl px-3 py-2 text-xs font-black transition sm:text-sm ${
                drawActive
                  ? 'bg-emerald-500 text-white shadow'
                  : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
              }`}
              title={drawActive ? 'أنت الآن في وضع الكتابة على الشاشة' : 'اضغط لتفعيل الرسم'}
            >
              {drawActive ? '✏️ الكتابة مفعّلة' : '🖱️ وضع التصفح'}
            </button>

            <div className="h-6 w-px bg-slate-200" />

            {/* Tool modes */}
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  setToolMode('pen');
                  setDrawActive(true);
                }}
                className={`rounded-xl px-2.5 py-1.5 text-sm font-black ${
                  toolMode === 'pen' ? 'bg-turq-500 text-white' : 'bg-slate-100 text-slate-700'
                }`}
                title="قلم حر"
              >
                ✏️
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('line');
                  setDrawActive(true);
                }}
                className={`flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-black sm:text-sm ${
                  toolMode === 'line' ? 'bg-brand-blue text-white' : 'bg-slate-100 text-slate-700'
                }`}
                title="قلم خط مستقيم"
              >
                <span>📏</span>
                <span>خط مستقيم</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('highlighter');
                  setDrawActive(true);
                }}
                className={`rounded-xl px-2.5 py-1.5 text-sm font-black ${
                  toolMode === 'highlighter'
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
                title="قلم تحديد شفاف"
              >
                🖍️
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('eraser');
                  setDrawActive(true);
                }}
                className={`rounded-xl px-2.5 py-1.5 text-sm font-black ${
                  toolMode === 'eraser' ? 'bg-rose-500 text-white' : 'bg-slate-100 text-slate-700'
                }`}
                title="ممحاة"
              >
                🧽
              </button>
            </div>

            {toolMode === 'line' && (
              <button
                type="button"
                onClick={() => setSnapStraightAxis((v) => !v)}
                className={`rounded-xl px-2.5 py-1.5 text-xs font-black transition ${
                  snapStraightAxis
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'bg-sky-50 text-sky-900 hover:bg-sky-100'
                }`}
                title="تثبيت الخط أفقيًا أو عموديًا تمامًا"
              >
                📐 {snapStraightAxis ? 'محاذاة ٩٠° مُفعّلة' : 'محاذاة ٩٠°'}
              </button>
            )}

            <div className="h-6 w-px bg-slate-200" />

            {/* Colors */}
            <div className="flex items-center gap-1.5">
              {PEN_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setColor(c.hex);
                    if (toolMode === 'eraser') setToolMode('pen');
                    setDrawActive(true);
                  }}
                  aria-label={c.label}
                  className={`h-6 w-6 rounded-full border-2 transition ${
                    color === c.hex && toolMode !== 'eraser'
                      ? 'scale-125 border-slate-900 ring-2 ring-turq-300'
                      : 'border-white shadow'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>

            <div className="h-6 w-px bg-slate-200" />

            {/* Thickness */}
            <div className="flex items-center gap-1">
              {[
                { val: 3, label: 'رفيع' },
                { val: 6, label: 'متوسط' },
                { val: 11, label: 'عريض' },
              ].map((s) => (
                <button
                  key={s.val}
                  type="button"
                  onClick={() => setSize(s.val)}
                  className={`rounded-xl px-2 py-1 text-xs font-black ${
                    size === s.val ? 'bg-turq-100 text-turq-900' : 'text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="h-6 w-px bg-slate-200" />

            {/* Actions */}
            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={handleUndo}
              className="rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-black text-slate-700 hover:bg-slate-200 disabled:opacity-40"
              title="تراجع"
            >
              ↩️ تراجع
            </button>
            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={handleClear}
              className="rounded-xl bg-rose-50 px-2.5 py-1.5 text-xs font-black text-rose-700 hover:bg-rose-100 disabled:opacity-40"
              title="مسح الكل"
            >
              🗑️ مسح
            </button>
            <button
              type="button"
              onClick={hideTools}
              className="rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-black text-white hover:bg-slate-900"
              title="إخفاء شريط أدوات القلم"
            >
              🙈 إخفاء الأدوات
            </button>
          </div>
        )}
      </div>
    </>
  );
};
