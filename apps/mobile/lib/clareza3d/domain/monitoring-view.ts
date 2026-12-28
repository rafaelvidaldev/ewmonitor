/** Pure presentation rules: unknown values stay null; periods use the plant timezone. */
export function readingNumber(value: string | number | null | undefined): number | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function energyNumber(value: string | number | null | undefined): number | null {
  const n = readingNumber(value);
  return n !== null && n >= 0 ? n : null;
}

export function plantClock(date: Date, timeZone?: string | null) {
  if (!Number.isFinite(date.getTime())) return null;
  const parts = (tz: string) => new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  let fields: Intl.DateTimeFormatPart[];
  try {
    fields = parts(timeZone || "America/Sao_Paulo");
  } catch {
    fields = parts("America/Sao_Paulo");
  }
  const get = (type: string) => fields.find((p) => p.type === type)?.value || "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) + Number(get("minute")) / 60 };
}

export interface DayChartPoint {
  hour: number;
  pvKw: number | null;
  loadKw: number | null;
}

export function dayChartPoints(rows: Array<{ ts: string; pv_w: string | null; load_w: string | null }>, day: string, timeZone?: string | null): DayChartPoint[] {
  return rows.flatMap((row) => {
    const clock = plantClock(new Date(row.ts), timeZone);
    if (!clock || clock.day !== day) return [];
    const pv = energyNumber(row.pv_w);
    const load = readingNumber(row.load_w);
    return [{ hour: clock.hour, pvKw: pv === null ? null : pv / 1000, loadKw: load === null ? null : Math.abs(load) / 1000 }];
  }).sort((a, b) => a.hour - b.hour);
}

/** Conservatively break the curve on explicit missing values or gaps > 10 min. */
export function chartSegments(points: DayChartPoint[], key: "pvKw" | "loadKw", maxGapHours = 10 / 60) {
  const segments: Array<Array<{ hour: number; value: number }>> = [];
  let segment: Array<{ hour: number; value: number }> = [];
  for (const point of [...points].sort((a, b) => a.hour - b.hour)) {
    const value = point[key];
    if (value === null || !Number.isFinite(value) || (segment.length > 0 && point.hour - segment.at(-1)!.hour > maxGapHours + 1e-6)) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    if (value !== null && Number.isFinite(value)) segment.push({ hour: point.hour, value });
  }
  if (segment.length) segments.push(segment);
  return segments;
}

export interface DailyRow {
  day: string;
  generated_kwh: string | null;
  consumed_kwh: string | null;
  exported_kwh: string | null;
  imported_kwh: string | null;
}

export function periodRows<T extends { day: string }>(rows: T[], period: "day" | "month" | "year", today: string): T[] {
  return rows.map(row => ({ ...row, day: String(row.day).slice(0, 10) })).filter(r =>
    period === "day" ? r.day === today : period === "month" ? r.day.startsWith(today.slice(0, 7)) : true
  );
}

/** An observed subtotal is not a complete total. Keep coverage separately. */
export function sumKnown<T>(rows: readonly T[], pick: (row: T) => string | number | null | undefined) {
  let sum = 0;
  let count = 0;
  for (const row of rows) {
    const value = energyNumber(pick(row));
    if (value !== null) { sum += value; count++; }
  }
  return { value: count > 0 ? sum : null, count, total: rows.length };
}

export function completeFlow(rows: DailyRow[], hasBattery: boolean) {
  if (!rows.length) return null;
  const gen = sumKnown(rows, r => r.generated_kwh);
  const exp = sumKnown(rows, r => r.exported_kwh);
  const imp = sumKnown(rows, r => r.imported_kwh);
  // Hybrid systems can export energy stored on a previous day. Do not infer self-consumption from generation minus exports.
  const selfUsed = !hasBattery && gen.count === rows.length && exp.count === rows.length && gen.value !== null && exp.value !== null && gen.value >= exp.value
    ? gen.value - exp.value : null;
  const exported = exp.count === rows.length ? exp.value : null;
  const imported = imp.count === rows.length ? imp.value : null;
  return selfUsed === null && exported === null && imported === null ? null : { selfUsed, exp: exported, imp: imported };
}

export function latestReading<T extends { ts: string }>(values: readonly T[]): T | undefined {
  return values.reduce<T | undefined>((best, item) => {
    const ts = Date.parse(item.ts);
    return Number.isFinite(ts) && (!best || ts > Date.parse(best.ts)) ? item : best;
  }, undefined);
}

export function resolveSelectedPlantId<T extends { id: string }>(plants: readonly T[], current: string | null) {
  return plants.some(p => p.id === current) ? current : plants[0]?.id ?? null;
}
