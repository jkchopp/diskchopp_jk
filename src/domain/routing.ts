/**
 * Planejador de rotas.
 *
 * 1. Paradas sem coordenadas não entram no cálculo e são marcadas para validação.
 * 2. Paradas travadas mantêm sua posição.
 * 3. Penaliza fortemente atrasos em janelas obrigatórias; dentro das ordens viáveis,
 *    minimiza distância (vizinho mais próximo + melhorias 2-opt/realocação).
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface RouteStopInput {
  id: string;
  point: GeoPoint | null;
  /** Instante (ms) de início/fim da janela obrigatória. */
  windowStart?: number | null;
  windowEnd?: number | null;
  serviceMinutes: number;
  priority?: number;
  /** Posição travada (0-based) na sequência final. */
  lockedPosition?: number | null;
}

export interface PlannedStop {
  id: string;
  position: number;
  distanceKm: number;
  arrival: number;
  departure: number;
  waitMinutes: number;
  lateMinutes: number;
  conflict: "late" | null;
}

export interface RoutePlan {
  stops: PlannedStop[];
  pendingAddress: string[];
  totalKm: number;
  conflicts: string[];
}

const ROAD_FACTOR = 1.3;

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s)) * ROAD_FACTOR;
}

export function simulate(
  order: RouteStopInput[],
  start: GeoPoint,
  startTime: number,
  speedKmh: number,
): { stops: PlannedStop[]; totalKm: number; lateMinutes: number } {
  let pos = start;
  let t = startTime;
  let totalKm = 0;
  let late = 0;
  const stops: PlannedStop[] = order.map((s, i) => {
    const km = haversineKm(pos, s.point!);
    totalKm += km;
    let arrival = t + (km / speedKmh) * 3600000;
    let wait = 0;
    if (s.windowStart && arrival < s.windowStart) {
      wait = (s.windowStart - arrival) / 60000;
      arrival = s.windowStart;
    }
    const lateMin = s.windowEnd && arrival > s.windowEnd ? (arrival - s.windowEnd) / 60000 : 0;
    late += lateMin;
    const departure = arrival + s.serviceMinutes * 60000;
    pos = s.point!;
    t = departure;
    return {
      id: s.id,
      position: i,
      distanceKm: Math.round(km * 10) / 10,
      arrival,
      departure,
      waitMinutes: Math.round(wait),
      lateMinutes: Math.round(lateMin),
      conflict: lateMin > 0.5 ? "late" : null,
    };
  });
  return { stops, totalKm: Math.round(totalKm * 10) / 10, lateMinutes: late };
}

function cost(order: RouteStopInput[], start: GeoPoint, startTime: number, speed: number): number {
  const r = simulate(order, start, startTime, speed);
  return r.lateMinutes * 1000 + r.totalKm;
}

export function planRoute(input: {
  start: GeoPoint;
  startTime: number;
  speedKmh?: number;
  stops: RouteStopInput[];
}): RoutePlan {
  const speed = input.speedKmh ?? 30;
  const pendingAddress = input.stops.filter((s) => !s.point).map((s) => s.id);
  const geo = input.stops.filter((s) => s.point);
  const locked = geo.filter((s) => s.lockedPosition !== null && s.lockedPosition !== undefined);
  const free = geo.filter((s) => s.lockedPosition === null || s.lockedPosition === undefined);
  const n = geo.length;

  // Vizinho mais próximo com preferência por janelas que vencem antes.
  const remaining = [...free];
  const seq: (RouteStopInput | null)[] = Array(n).fill(null);
  for (const l of locked) {
    const p = Math.min(Math.max(0, l.lockedPosition!), n - 1);
    let idx = p;
    while (seq[idx] && idx < n - 1) idx++;
    while (seq[idx] && idx > 0) idx--;
    seq[idx] = l;
  }
  let cur = input.start;
  let t = input.startTime;
  for (let i = 0; i < n; i++) {
    if (seq[i]) {
      cur = seq[i]!.point!;
      continue;
    }
    let best = 0;
    let bestScore = Infinity;
    remaining.forEach((s, idx) => {
      const km = haversineKm(cur, s.point!);
      const arrival = t + (km / speed) * 3600000;
      const slack = s.windowEnd ? (s.windowEnd - arrival) / 60000 : 10000;
      const urgency = slack < 90 ? -1000 + slack : 0;
      const score = km + urgency - (s.priority ?? 0) * 2;
      if (score < bestScore) {
        bestScore = score;
        best = idx;
      }
    });
    const chosen = remaining.splice(best, 1)[0];
    seq[i] = chosen;
    const km = haversineKm(cur, chosen.point!);
    t = Math.max(t + (km / speed) * 3600000, chosen.windowStart ?? 0) + chosen.serviceMinutes * 60000;
    cur = chosen.point!;
  }
  let order = seq as RouteStopInput[];
  const isLocked = (i: number) => order[i].lockedPosition !== null && order[i].lockedPosition !== undefined;

  // Melhorias locais: troca de pares (respeitando travas).
  let improved = true;
  let guard = 0;
  let bestCost = cost(order, input.start, input.startTime, speed);
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        if (isLocked(i) || isLocked(j)) continue;
        const candidate = [...order];
        // 2-opt: inverte o trecho i..j se não houver travas no meio
        const segment = candidate.slice(i, j + 1);
        if (segment.some((s) => s.lockedPosition !== null && s.lockedPosition !== undefined)) {
          [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
        } else {
          candidate.splice(i, j - i + 1, ...segment.reverse());
        }
        const c = cost(candidate, input.start, input.startTime, speed);
        if (c + 1e-9 < bestCost) {
          order = candidate;
          bestCost = c;
          improved = true;
        }
      }
    }
  }
  const sim = simulate(order, input.start, input.startTime, speed);
  return {
    stops: sim.stops,
    pendingAddress,
    totalKm: sim.totalKm,
    conflicts: sim.stops.filter((s) => s.conflict).map((s) => s.id),
  };
}

/** Recalcula horários de uma ordem manual, sem reordenar. */
export function evaluateManualOrder(input: {
  start: GeoPoint;
  startTime: number;
  speedKmh?: number;
  stops: RouteStopInput[];
}): RoutePlan {
  const geo = input.stops.filter((s) => s.point);
  const sim = simulate(geo, input.start, input.startTime, input.speedKmh ?? 30);
  return {
    stops: sim.stops,
    pendingAddress: input.stops.filter((s) => !s.point).map((s) => s.id),
    totalKm: sim.totalKm,
    conflicts: sim.stops.filter((s) => s.conflict).map((s) => s.id),
  };
}
