/**
 * Gráfico de área (SVG renderizado no servidor, sem biblioteca).
 * A curva usa viewBox esticável; rótulos e o ponto de destaque ficam em HTML
 * para não distorcer texto. Leitores de tela recebem um resumo em texto.
 */
export interface ChartPoint {
  label: string;
  value: number;
}

function smoothPath(pts: [number, number][]) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const t = 0.18;
    const c1x = p1[0] + (p2[0] - p0[0]) * t;
    const c1y = p1[1] + (p2[1] - p0[1]) * t;
    const c2x = p2[0] - (p3[0] - p1[0]) * t;
    const c2y = p2[1] - (p3[1] - p1[1]) * t;
    // Pontos de controle limitados ao intervalo do segmento: a curva nunca passa do valor real (nem abaixo de zero).
    const lo = Math.min(p1[1], p2[1]);
    const hi = Math.max(p1[1], p2[1]);
    const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
    d += ` C${c1x},${clamp(c1y)} ${c2x},${clamp(c2y)} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / exp;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * exp;
}

export function AreaChart({ points, format, title }: { points: ChartPoint[]; format: (v: number) => string; title: string }) {
  const W = 100;
  const H = 40;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const n = points.length;
  const xy: [number, number][] = points.map((p, i) => [n === 1 ? W / 2 : (i / (n - 1)) * W, H - (p.value / max) * H]);
  const line = smoothPath(xy);
  const area = xy.length ? `${line} L${xy[xy.length - 1][0]},${H} L${xy[0][0]},${H} Z` : "";
  const peakIdx = points.reduce((best, p, i) => (p.value > (points[best]?.value ?? -1) ? i : best), 0);
  const peak = points[peakIdx];
  const total = points.reduce((s, p) => s + p.value, 0);
  const ticks = [1, 0.75, 0.5, 0.25, 0];
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const gradId = `area-${title.replace(/\W+/g, "-")}`;

  return (
    <figure className="w-full">
      <figcaption className="sr-only">
        {title}: total {format(total)} em {n} período(s); maior valor {peak ? `${format(peak.value)} em ${peak.label}` : "—"}.
      </figcaption>
      <div className="flex gap-3" aria-hidden>
        <div className="flex h-56 flex-col justify-between text-right text-[11px] text-stone-500 tabular dark:text-stone-400">
          {ticks.map((t) => (
            <span key={t} className="leading-none">
              {format(max * t)}
            </span>
          ))}
        </div>
        <div className="flex-1">
          <div className="relative h-56">
            {ticks.map((t) => (
              <div key={t} className="absolute inset-x-0 border-t border-dashed border-stone-200 dark:border-white/[0.08]" style={{ top: `${(1 - t) * 100}%` }} />
            ))}
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#E85002" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#E85002" stopOpacity="0" />
                </linearGradient>
              </defs>
              {area ? <path d={area} fill={`url(#${gradId})`} /> : null}
              {line ? <path d={line} fill="none" stroke="#E85002" strokeWidth={2.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" /> : null}
            </svg>
            {peak && peak.value > 0 ? (
              <div className="absolute" style={{ left: `${xy[peakIdx][0]}%`, top: `${(xy[peakIdx][1] / H) * 100}%` }}>
                <div className={`absolute bottom-3 ${xy[peakIdx][0] > 80 ? "right-0 translate-x-2" : xy[peakIdx][0] < 20 ? "left-0 -translate-x-2" : "left-1/2 -translate-x-1/2"}`} style={{ whiteSpace: "nowrap" }}>
                  <span className="block rounded-full bg-brand-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-glow">{format(peak.value)}</span>
                </div>
                <div className="size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand-600 shadow-[0_0_14px_3px_rgb(232_80_2/0.6)] dark:border-stone-900" />
              </div>
            ) : null}
          </div>
          <div className="relative mt-2 h-4 text-[11px] text-stone-500 dark:text-stone-400">
            {points.map((p, i) =>
              i % labelEvery === 0 || i === n - 1 ? (
                <span key={i} className={i === 0 ? "absolute left-0" : i === n - 1 ? "absolute right-0" : "absolute -translate-x-1/2"} style={i === 0 || i === n - 1 ? undefined : { left: `${xy[i][0]}%` }}>
                  {p.label}
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
    </figure>
  );
}
