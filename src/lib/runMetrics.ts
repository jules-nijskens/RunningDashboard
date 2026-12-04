import type { Lap, Run } from '@/types/run';

export interface RunMetrics {
  mainLapCount: number;
  mainDistanceKm: number;
  mainPace: string;
  mainPaceSec: number;
  mainHR?: number;
  /** Pace change first → last main lap in sec/km (positive = slowed down) */
  paceDriftSec?: number;
  /** HR change first → last main lap in bpm */
  hrDrift?: number;
  /** Cardiac decoupling %: drop in speed/HR efficiency from first to second half of the main effort (positive = worse) */
  decouplingPct?: number;
}

export function parsePaceSec(p?: string): number {
  if (!p) return NaN;
  const parts = p.split(':').map(Number);
  if (parts.some(isNaN)) return NaN;
  return parts.length === 2 ? parts[0] * 60 + parts[1] : NaN;
}

function parseTimeSec(t?: string): number {
  if (!t) return NaN;
  const parts = t.split(':').map(Number);
  if (parts.some(isNaN)) return NaN;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return NaN;
}

export function formatPace(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const wavg = (vals: { v: number; w: number }[]) => {
  const tw = vals.reduce((a, b) => a + b.w, 0);
  return tw ? vals.reduce((a, b) => a + b.v * b.w, 0) / tw : NaN;
};

/** Efficiency = speed (m/s) per bpm, weighted by lap time. */
function efficiency(laps: (Lap & { paceSec: number; timeSec: number })[]) {
  const hrLaps = laps.filter((l) => l.avgHR > 0);
  if (!hrLaps.length) return NaN;
  const speed = wavg(hrLaps.map((l) => ({ v: 1000 / l.paceSec, w: l.timeSec })));
  const hr = wavg(hrLaps.map((l) => ({ v: l.avgHR, w: l.timeSec })));
  return speed / hr;
}

/**
 * Deterministic metrics for the "main effort" of a run.
 * For Tempo/Interval/Race/Time Trial the main effort is the set of laps close to the fastest lap
 * (drops warm-up, cool-down and recovery jogs); for other run types it's all valid laps.
 */
export function computeRunMetrics(run: Pick<Run, 'runType' | 'laps'>): RunMetrics | null {
  const laps = (run.laps || [])
    .map((l) => ({ ...l, paceSec: parsePaceSec(l.avgPace), timeSec: parseTimeSec(l.time) }))
    // ignore tiny laps (e.g. watch left running at the end) and unparsable ones
    .filter((l) => l.distance >= 0.4 && isFinite(l.paceSec) && isFinite(l.timeSec) && l.paceSec > 0);
  if (laps.length === 0) return null;

  const qualityTypes = ['Tempo', 'Interval', 'Race', 'Time Trial'];
  let main = laps;
  if (qualityTypes.includes(run.runType) && laps.length > 2) {
    const fastest = Math.min(...laps.map((l) => l.paceSec));
    main = laps.filter((l) => l.paceSec <= fastest * 1.08);
    if (main.length === 0) main = laps;
  }

  const mainPaceSec = wavg(main.map((l) => ({ v: l.paceSec, w: l.distance })));
  const hrLaps = main.filter((l) => l.avgHR > 0);
  const mainHR = hrLaps.length ? Math.round(wavg(hrLaps.map((l) => ({ v: l.avgHR, w: l.timeSec })))) : undefined;

  const out: RunMetrics = {
    mainLapCount: main.length,
    mainDistanceKm: Math.round(main.reduce((a, l) => a + l.distance, 0) * 100) / 100,
    mainPace: formatPace(mainPaceSec),
    mainPaceSec,
    mainHR,
  };

  if (main.length >= 2) {
    const first = main[0];
    const last = main[main.length - 1];
    out.paceDriftSec = Math.round(last.paceSec - first.paceSec);
    if (first.avgHR > 0 && last.avgHR > 0) out.hrDrift = Math.round(last.avgHR - first.avgHR);
  }

  if (main.length >= 4) {
    const half = Math.floor(main.length / 2);
    const e1 = efficiency(main.slice(0, half));
    const e2 = efficiency(main.slice(main.length - half));
    if (isFinite(e1) && isFinite(e2) && e1 > 0) out.decouplingPct = Math.round(((e1 - e2) / e1) * 1000) / 10;
  }

  return out;
}

export function describeMetrics(m: RunMetrics | null): string {
  if (!m) return 'n/a';
  const parts = [`main effort ${m.mainDistanceKm}km over ${m.mainLapCount} laps @ ${m.mainPace}/km`];
  if (m.mainHR) parts.push(`avg HR ${m.mainHR}bpm`);
  if (m.paceDriftSec !== undefined) parts.push(`pace drift first→last lap ${m.paceDriftSec >= 0 ? '+' : ''}${m.paceDriftSec}s/km`);
  if (m.hrDrift !== undefined) parts.push(`HR drift ${m.hrDrift >= 0 ? '+' : ''}${m.hrDrift}bpm`);
  if (m.decouplingPct !== undefined) parts.push(`decoupling ${m.decouplingPct}%`);
  return parts.join(', ');
}
