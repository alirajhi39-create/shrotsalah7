import React, { useEffect, useRef, useState } from 'react';

interface StrokePoint {
  x: number;
  y: number;
}

type ShapeKind = 'circle' | 'square' | 'triangle';

interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type ToolMode = 'pen' | 'line' | 'shape' | 'highlighter' | 'eraser';

interface Stroke {
  points: StrokePoint[];
  color: string;
  size: number;
  isHighlighter: boolean;
  isEraser: boolean;
  isLine?: boolean;
  shape?: ShapeKind;
  bbox?: BoundingBox;
}

const PEN_COLORS = [
  { id: 'red', hex: '#e11d48', label: 'أحمر' },
  { id: 'blue', hex: '#1e6fd9', label: 'أزرق' },
  { id: 'teal', hex: '#178b8b', label: 'تركوازي' },
  { id: 'green', hex: '#16a34a', label: 'أخضر' },
  { id: 'orange', hex: '#ea580c', label: 'برتقالي' },
  { id: 'dark', hex: '#0f172a', label: 'أسود' },
];

const SIZES = [
  { val: 3, label: 'رفيع' },
  { val: 6, label: 'متوسط' },
  { val: 11, label: 'عريض' },
];

/* ---------- Geometry helpers for shape recognition ---------- */

const distance = (a: StrokePoint, b: StrokePoint) => Math.hypot(b.x - a.x, b.y - a.y);

const getBoundingBox = (points: StrokePoint[]): BoundingBox => {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
};

const pathLength = (points: StrokePoint[]) => {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
};

const perpendicularDistance = (p: StrokePoint, a: StrokePoint, b: StrokePoint) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return distance(p, a);
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
  const clamped = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + clamped * dx), p.y - (a.y + clamped * dy));
};

const simplifyPoints = (points: StrokePoint[], epsilon: number): StrokePoint[] => {
  if (points.length < 3) return points;
  let maxDist = 0;
  let index = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPoints(points.slice(0, index + 1), epsilon);
    const right = simplifyPoints(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
};

const recognizeShape = (points: StrokePoint[]): ShapeKind | 'line' | null => {
  if (points.length < 6) return null;

  const box = getBoundingBox(points);
  const diagonal = Math.hypot(box.w, box.h);
  if (diagonal < 40) return null;

  const total = pathLength(points);
  if (total < diagonal * 0.9) return null;

  const start = points[0];
  const end = points[points.length - 1];
  const closingGap = distance(start, end);
  const isClosed = closingGap < diagonal * 0.4;
  const straightness = distance(start, end) / Math.max(total, 1);

  if (!isClosed && straightness > 0.93) return 'line';
  if (!isClosed) return null;

  const center = points.reduce(
    (acc, p) => ({ x: acc.x + p.x / points.length, y: acc.y + p.y / points.length }),
    { x: 0, y: 0 }
  );
  const radii = points.map((p) => distance(p, center));
  const meanRadius = radii.reduce((a, b) => a + b, 0) / radii.length;
  const circularity =
    radii.reduce((acc, r) => acc + Math.abs(r - meanRadius), 0) / radii.length / Math.max(meanRadius, 1);

  const simplified = simplifyPoints(points, diagonal * 0.055);
  const vertices = [...simplified];
  if (vertices.length > 2 && distance(vertices[0], vertices[vertices.length - 1]) < diagonal * 0.12) {
    vertices.pop();
  }

  const aspect = box.w / Math.max(box.h, 1);
  const isRoundishAspect = aspect > 0.65 && aspect < 1.55;

  if (circularity < 0.16 && isRoundishAspect) return 'circle';
  if (vertices.length === 3) return 'triangle';
  if ((vertices.length === 4 || vertices.length === 5) && circularity > 0.12) return 'square';
  if (circularity < 0.24 && isRoundishAspect) return 'circle';
  if (aspect > 0.6 && aspect < 1.65) return 'square';

  return null;
};

const getShapeBoundingBox = (start: StrokePoint, current: StrokePoint): BoundingBox => {
  const half = Math.max(Math.abs(current.x - start.x), Math.abs(current.y - start.y)) / 2;
  const cx = (start.x + current.x) / 2;
  const cy = (start.y + current.y) / 2;
  return { x: cx - half, y: cy - half, w: half * 2, h: half * 2 };
};

export const WhiteboardPen: React.FC = () => {
  const [toolsVisible, setToolsVisible] = useState(false);
  const [drawActive, setDrawActive] = useState(false);
  const [toolMode, setToolMode] = useState<ToolMode>('pen');
  const [shapeKind, setShapeKind] = useState<ShapeKind>('circle');
  const [autoShapes, setAutoShapes] = useState(true);
  const [snapStraightAxis, setSnapStraightAxis] = useState(false);
  const [color, setColor] = useState('#e11d48');
  const [size, setSize] = useState<number>(4);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [lastDetected, setLastDetected] = useState<ShapeKind | 'line' | null>(null);
  const [openPanel, setOpenPanel] = useState<null | 'colors' | 'size' | 'shape' | 'more'>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);
  const shapeStartRef = useRef<StrokePoint | null>(null);

  const redrawAll = (list: Stroke[], activeStroke: Stroke | null = null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const drawOne = (s: Stroke) => {
      if (s.points.length === 0 && !s.shape) return;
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

      if (s.shape && s.bbox) {
        const { x, y, w, h } = s.bbox;
        const cx = (x + w / 2) * dpr;
        const cy = (y + h / 2) * dpr;
        ctx.beginPath();
        if (s.shape === 'circle') {
          ctx.arc(cx, cy, ((w + h) / 4) * dpr, 0, Math.PI * 2);
        } else if (s.shape === 'square') {
          const side = ((w + h) / 2) * dpr;
          ctx.rect(cx - side / 2, cy - side / 2, side, side);
        } else {
          const side = ((w + h) / 2) * dpr;
          ctx.moveTo(cx, cy - side / 2);
          ctx.lineTo(cx + side / 2, cy + side / 2);
          ctx.lineTo(cx - side / 2, cy + side / 2);
          ctx.closePath();
        }
        ctx.stroke();
        ctx.restore();
        return;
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
    if (absX > absY * 2) return { x: rawEnd.x, y: start.y };
    if (absY > absX * 2) return { x: start.x, y: rawEnd.y };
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
    const point = { x: e.clientX, y: e.clientY };
    shapeStartRef.current = point;

    if (toolMode === 'shape') {
      currentStrokeRef.current = {
        points: [point, point],
        color,
        size,
        isHighlighter: false,
        isEraser: false,
        shape: shapeKind,
        bbox: getShapeBoundingBox(point, point),
      };
    } else {
      currentStrokeRef.current = {
        points: [point],
        color,
        size,
        isHighlighter: toolMode === 'highlighter',
        isEraser: toolMode === 'eraser',
        isLine: (toolMode === 'line' || e.shiftKey) && toolMode !== 'eraser',
      };
    }
    redrawAll(strokes, currentStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawActive || !isDrawingRef.current || !currentStrokeRef.current) return;
    const stroke = currentStrokeRef.current;
    const rawPt = { x: e.clientX, y: e.clientY };

    if (stroke.shape) {
      const start = shapeStartRef.current || stroke.points[0];
      stroke.points = [start, rawPt];
      stroke.bbox = getShapeBoundingBox(start, rawPt);
    } else if (stroke.isLine || (e.shiftKey && !stroke.isEraser)) {
      stroke.isLine = true;
      const start = stroke.points[0];
      stroke.points = [start, computeLineEnd(start, rawPt, e.shiftKey)];
    } else {
      stroke.points.push(rawPt);
    }
    redrawAll(strokes, stroke);
  };

  const finishStroke = () => {
    if (!isDrawingRef.current || !currentStrokeRef.current) return;
    isDrawingRef.current = false;
    let finished = currentStrokeRef.current;
    currentStrokeRef.current = null;
    shapeStartRef.current = null;

    if (!finished.shape && !finished.isEraser && !finished.isHighlighter && finished.points.length > 5) {
      if (autoShapes) {
        const detected = recognizeShape(finished.points);
        if (detected === 'line') {
          finished = {
            ...finished,
            points: [finished.points[0], finished.points[finished.points.length - 1]],
            isLine: true,
          };
          setLastDetected('line');
        } else if (detected) {
          finished = { ...finished, shape: detected, bbox: getBoundingBox(finished.points), points: [] };
          setLastDetected(detected);
        } else {
          setLastDetected(null);
        }
      }
    } else if (finished.shape) {
      setLastDetected(finished.shape);
    }

    setStrokes((prev) => [...prev, finished]);
  };

  const handleUndo = () => setStrokes((prev) => prev.slice(0, -1));
  const handleClear = () => setStrokes([]);

  const openAndActivate = () => {
    setToolsVisible(true);
    setDrawActive(true);
  };

  const hideTools = () => {
    setToolsVisible(false);
    setDrawActive(false);
    setOpenPanel(null);
  };

  const pickTool = (mode: ToolMode) => {
    setToolMode(mode);
    setDrawActive(true);
    if (mode === 'shape') {
      setOpenPanel('shape');
    } else {
      setOpenPanel(null);
    }
  };

  const togglePanel = (panel: 'colors' | 'size' | 'shape' | 'more') => {
    setOpenPanel((prev) => (prev === panel ? null : panel));
  };

  const detectedLabel =
    lastDetected === 'circle'
      ? 'دائرة ⭕'
      : lastDetected === 'square'
        ? 'مربع ⬛'
        : lastDetected === 'triangle'
          ? 'مثلث 🔺'
          : lastDetected === 'line'
            ? 'خط 📏'
            : null;

  const smallBtn =
    'grid h-8 w-8 place-items-center rounded-lg text-[15px] leading-none transition-colors';

  const activeCls = 'bg-turq-500 text-white shadow-sm';
  const idleCls = 'text-slate-600 hover:bg-slate-100';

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

      {/* Compact Floating Toolbar */}
      <div className="no-print fixed bottom-3 left-3 z-[80] flex items-end gap-1.5">
        {!toolsVisible ? (
          <>
            <button
              type="button"
              onClick={openAndActivate}
              className="flex items-center gap-1.5 rounded-xl border border-turq-200 bg-white/95 px-2.5 py-2 text-xs font-black text-turq-900 shadow-lg backdrop-blur transition hover:bg-turq-50"
              title="إظهار أدوات القلم (رسم على العرض)"
            >
              <span className="text-sm">✏️</span>
              <span>قلم العرض</span>
            </button>
            {strokes.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="grid h-8 w-8 place-items-center rounded-xl border border-rose-200 bg-white/95 text-xs shadow-lg hover:bg-rose-50"
                title="مسح كل الكتابة"
              >
                🗑️
              </button>
            )}
          </>
        ) : (
          <div className="relative">
            {/* Popovers render above the compact bar */}
            {openPanel === 'colors' && (
              <div className="animate-pop absolute bottom-full left-0 mb-2 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                {PEN_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setColor(c.hex);
                      if (toolMode === 'eraser' || toolMode === 'highlighter') setToolMode('pen');
                      setDrawActive(true);
                    }}
                    aria-label={c.label}
                    title={c.label}
                    className={`h-6 w-6 rounded-full border transition ${
                      color === c.hex
                        ? 'scale-110 border-slate-900 ring-2 ring-turq-200'
                        : 'border-white shadow'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            )}

            {openPanel === 'size' && (
              <div className="animate-pop absolute bottom-full left-0 mb-2 flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                {SIZES.map((s) => (
                  <button
                    key={s.val}
                    type="button"
                    onClick={() => {
                      setSize(s.val);
                      setOpenPanel(null);
                    }}
                    className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-black ${
                      size === s.val ? 'bg-turq-100 text-turq-900' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span
                      className="inline-block rounded-full bg-current"
                      style={{ width: s.val + 2, height: s.val + 2 }}
                    />
                    {s.label}
                  </button>
                ))}
              </div>
            )}

            {openPanel === 'shape' && (
              <div className="animate-pop absolute bottom-full left-0 mb-2 flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                {[
                  { kind: 'circle' as ShapeKind, label: '⭕ دائرة' },
                  { kind: 'square' as ShapeKind, label: '⬛ مربع' },
                  { kind: 'triangle' as ShapeKind, label: '🔺 مثلث' },
                ].map((s) => (
                  <button
                    key={s.kind}
                    type="button"
                    onClick={() => {
                      setShapeKind(s.kind);
                      setToolMode('shape');
                      setDrawActive(true);
                      setOpenPanel(null);
                    }}
                    className={`rounded-lg px-2 py-1 text-[11px] font-black ${
                      shapeKind === s.kind && toolMode === 'shape'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-700 hover:bg-indigo-50'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}

            {openPanel === 'more' && (
              <div className="animate-pop absolute bottom-full left-0 mb-2 w-56 space-y-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => setAutoShapes((v) => !v)}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-100"
                >
                  <span>🔷 تحويل تلقائي للأشكال</span>
                  <span className={autoShapes ? 'text-emerald-600' : 'text-slate-400'}>
                    {autoShapes ? 'مفعّل' : 'متوقف'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSnapStraightAxis((v) => !v)}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-100"
                >
                  <span>📐 محاذاة الخط ٩٠°</span>
                  <span className={snapStraightAxis ? 'text-emerald-600' : 'text-slate-400'}>
                    {snapStraightAxis ? 'مفعّل' : 'متوقف'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={strokes.length === 0}
                  onClick={handleUndo}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  ↩️ تراجع عن آخر رسم
                </button>
                <button
                  type="button"
                  disabled={strokes.length === 0}
                  onClick={handleClear}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-black text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                >
                  🗑️ مسح كل الرسومات
                </button>
                <button
                  type="button"
                  onClick={hideTools}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-100"
                >
                  🙈 إخفاء شريط الأدوات
                </button>
              </div>
            )}

            {/* The compact single-row bar */}
            <div className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white/95 px-1 py-1 shadow-lg backdrop-blur">
              {/* Draw on/off */}
              <button
                type="button"
                onClick={() => setDrawActive((v) => !v)}
                className={`${smallBtn} ${
                  drawActive ? 'bg-emerald-500 text-white' : 'bg-amber-100 text-amber-800'
                }`}
                title={drawActive ? 'الكتابة مفعّلة — اضغط للتصفح' : 'وضع التصفح — اضغط للكتابة'}
              >
                {drawActive ? '✏️' : '🖱️'}
              </button>

              <span className="mx-0.5 h-5 w-px bg-slate-200" />

              <button
                type="button"
                onClick={() => pickTool('pen')}
                className={`${smallBtn} ${toolMode === 'pen' ? activeCls : idleCls}`}
                title="قلم حر"
              >
                ✏️
              </button>
              <button
                type="button"
                onClick={() => pickTool('line')}
                className={`${smallBtn} ${toolMode === 'line' ? 'bg-brand-blue text-white shadow-sm' : idleCls}`}
                title="خط مستقيم"
              >
                📏
              </button>
              <button
                type="button"
                onClick={() => togglePanel('shape')}
                className={`${smallBtn} ${
                  toolMode === 'shape' ? 'bg-indigo-600 text-white shadow-sm' : idleCls
                }`}
                title="أشكال هندسية منتظمة"
              >
                📐
              </button>
              <button
                type="button"
                onClick={() => pickTool('highlighter')}
                className={`${smallBtn} ${toolMode === 'highlighter' ? 'bg-amber-500 text-white' : idleCls}`}
                title="قلم تحديد"
              >
                🖍️
              </button>
              <button
                type="button"
                onClick={() => pickTool('eraser')}
                className={`${smallBtn} ${toolMode === 'eraser' ? 'bg-rose-500 text-white' : idleCls}`}
                title="ممحاة"
              >
                🧽
              </button>

              <span className="mx-0.5 h-5 w-px bg-slate-200" />

              {/* Current color */}
              <button
                type="button"
                onClick={() => togglePanel('colors')}
                className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 hover:bg-slate-100"
                title="لون القلم"
              >
                <span
                  className="h-4 w-4 rounded-full border border-slate-300"
                  style={{ backgroundColor: color }}
                />
              </button>

              {/* Current thickness */}
              <button
                type="button"
                onClick={() => togglePanel('size')}
                className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100"
                title="سمك القلم"
              >
                <span
                  className="rounded-full bg-slate-700"
                  style={{ width: Math.min(size + 2, 13), height: Math.min(size + 2, 13) }}
                />
              </button>

              <button
                type="button"
                onClick={() => togglePanel('more')}
                className={`${smallBtn} ${openPanel === 'more' ? activeCls : idleCls}`}
                title="خيارات أخرى (تراجع، مسح، إخفاء)"
              >
                ⋯
              </button>
            </div>

            {/* Tiny status hint */}
            <div className="pointer-events-none mt-1 flex items-center gap-1.5 text-[10px] font-bold text-slate-500">
              {toolMode === 'shape' ? (
                <span>📐 اسحب لرسم {shapeKind === 'circle' ? 'دائرة' : shapeKind === 'square' ? 'مربع' : 'مثلث'} منتظم</span>
              ) : autoShapes ? (
                <span>💡 ارسم شكلًا مغلقًا ليتحول تلقائيًا</span>
              ) : (
                <span>💡 التحويل التلقائي متوقف</span>
              )}
              {detectedLabel && (
                <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 font-black text-emerald-800">
                  {detectedLabel}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
