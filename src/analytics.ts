import {
  addDays,
  daysBetween,
  diaryDay,
  minutesOfDay,
  weekday,
  type IntakeRecord,
  type Nutriments100,
  type Snapshot,
} from './snapshot.js';

/** Totals of one or more intakes. Masses in g unless suffixed. */
export interface Nutrients {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  sugarG: number;
  saturatedFatG: number;
  fiberG: number;
  monounsaturatedFatG: number;
  polyunsaturatedFatG: number;
  transFatG: number;
  cholesterolMg: number;
  sodiumMg: number;
  potassiumMg: number;
  magnesiumMg: number;
  calciumMg: number;
  ironMg: number;
  zincMg: number;
  phosphorusMg: number;
  vitaminAUg: number;
  vitaminCMg: number;
  vitaminDUg: number;
  vitaminB6Mg: number;
  vitaminB12Ug: number;
  niacinMg: number;
}

const FIELD_MAP: [keyof Nutrients, keyof Nutriments100][] = [
  ['kcal', 'energyKcal100'],
  ['proteinG', 'proteins100'],
  ['carbsG', 'carbohydrates100'],
  ['fatG', 'fat100'],
  ['sugarG', 'sugars100'],
  ['saturatedFatG', 'saturatedFat100'],
  ['fiberG', 'fiber100'],
  ['monounsaturatedFatG', 'monounsaturatedFat100'],
  ['polyunsaturatedFatG', 'polyunsaturatedFat100'],
  ['transFatG', 'transFat100'],
  ['cholesterolMg', 'cholesterol100'],
  ['sodiumMg', 'sodium100'],
  ['potassiumMg', 'potassium100'],
  ['magnesiumMg', 'magnesium100'],
  ['calciumMg', 'calcium100'],
  ['ironMg', 'iron100'],
  ['zincMg', 'zinc100'],
  ['phosphorusMg', 'phosphorus100'],
  ['vitaminAUg', 'vitaminA100'],
  ['vitaminCMg', 'vitaminC100'],
  ['vitaminDUg', 'vitaminD100'],
  ['vitaminB6Mg', 'vitaminB6100'],
  ['vitaminB12Ug', 'vitaminB12100'],
  ['niacinMg', 'niacin100'],
];

export const nutrientKeys = FIELD_MAP.map(([k]) => k);

/** The app's nutrient panel keys → the matching [Nutrients] field. */
export const REFERENCE_FIELDS: Record<string, keyof Nutrients> = {
  fiber: 'fiberG',
  sodium: 'sodiumMg',
  saturated_fat: 'saturatedFatG',
  sugar: 'sugarG',
  calcium: 'calciumMg',
  iron: 'ironMg',
  potassium: 'potassiumMg',
  vitamin_d: 'vitaminDUg',
  vitamin_b12: 'vitaminB12Ug',
  magnesium: 'magnesiumMg',
};

export function emptyNutrients(): Nutrients {
  return Object.fromEntries(nutrientKeys.map((k) => [k, 0])) as unknown as Nutrients;
}

const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function nutrientsOf(intake: IntakeRecord): Nutrients {
  const out = emptyNutrients();
  const factor = finite(intake.amount) / 100;
  const n = intake.meal?.nutriments ?? {};
  for (const [key, field] of FIELD_MAP) out[key] = finite(n[field]) * factor;
  return out;
}

export function addInto(target: Nutrients, add: Nutrients): Nutrients {
  for (const k of nutrientKeys) target[k] += add[k];
  return target;
}

export function scale(n: Nutrients, by: number): Nutrients {
  const out = emptyNutrients();
  for (const k of nutrientKeys) out[k] = n[k] * by;
  return out;
}

export function round(n: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function rounded(n: Nutrients): Nutrients {
  const out = emptyNutrients();
  for (const k of nutrientKeys) out[k] = round(n[k], k.endsWith('Ug') ? 2 : 1);
  return out;
}

/** Only the non-zero fields, for compact output. */
export function compact(n: Nutrients): Partial<Nutrients> {
  const out: Partial<Nutrients> = {};
  for (const k of nutrientKeys) {
    const v = round(n[k], k.endsWith('Ug') ? 2 : 1);
    if (v !== 0) out[k] = v;
  }
  return out;
}

export function foodLabel(intake: { meal: { name?: string | null; brands?: string | null } }): string {
  const name = intake.meal?.name?.trim() || 'Unnamed food';
  const brand = intake.meal?.brands?.trim();
  return brand ? `${name} (${brand})` : name;
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

export interface DayRow {
  date: string;
  weekday: string;
  logged: boolean;
  entries: number;
  kcal: number;
  kcalGoal: number | null;
  kcalVsGoal: number | null;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  sugarG: number;
  sodiumMg: number;
  burnedKcal: number;
  waterMl: number;
  weightKg: number | null;
}

const WEEKDAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Indexes a snapshot by diary day and answers every read the MCP offers. */
export class Diary {
  readonly offset: number;
  private readonly intakesByDay = new Map<string, IntakeRecord[]>();
  private readonly burnedByDay = new Map<string, number>();
  private readonly waterByDay = new Map<string, number>();
  private readonly weightByDay = new Map<string, number>();
  private readonly trackedByDay = new Map<string, Snapshot['trackedDays'][number]>();

  constructor(readonly snapshot: Snapshot) {
    this.offset = snapshot.settings?.dayStartOffsetMinutes ?? 0;
    for (const i of snapshot.intakes) push(this.intakesByDay, diaryDay(i.dateTime, this.offset), i);
    for (const a of snapshot.activities) {
      const d = diaryDay(a.date, this.offset);
      this.burnedByDay.set(d, (this.burnedByDay.get(d) ?? 0) + finite(a.burnedKcal));
    }
    for (const w of snapshot.water) {
      const d = diaryDay(w.dateTime, this.offset);
      this.waterByDay.set(d, (this.waterByDay.get(d) ?? 0) + finite(w.amountMl));
    }
    for (const w of snapshot.weights) this.weightByDay.set(w.date.slice(0, 10), w.weightKg);
    for (const t of snapshot.trackedDays) this.trackedByDay.set(t.day.slice(0, 10), t);
  }

  /** First and last diary day holding anything. */
  get coverage(): { first: string | null; last: string | null } {
    const days = [
      ...this.intakesByDay.keys(),
      ...this.weightByDay.keys(),
      ...this.waterByDay.keys(),
      ...this.burnedByDay.keys(),
    ].sort();
    return { first: days[0] ?? null, last: days.at(-1) ?? null };
  }

  /** The latest day with data, or the snapshot's own date. */
  get latestDay(): string {
    return this.coverage.last ?? this.snapshot.generatedAt.slice(0, 10);
  }

  intakesOn(date: string): IntakeRecord[] {
    return [...(this.intakesByDay.get(date) ?? [])].sort((a, b) => a.dateTime.localeCompare(b.dateTime));
  }

  intakesBetween(start: string, end: string): IntakeRecord[] {
    return daysBetween(start, end).flatMap((d) => this.intakesOn(d));
  }

  totalsOn(date: string): Nutrients {
    return this.intakesOn(date).reduce((acc, i) => addInto(acc, nutrientsOf(i)), emptyNutrients());
  }

  goalOn(date: string): number | null {
    const tracked = this.trackedByDay.get(date);
    return tracked ? finite(tracked.calorieGoal) : null;
  }

  weightOn(date: string): number | null {
    return this.weightByDay.get(date) ?? null;
  }

  row(date: string): DayRow {
    const totals = this.totalsOn(date);
    const goal = this.goalOn(date);
    const entries = this.intakesOn(date).length;
    return {
      date,
      weekday: WEEKDAYS[weekday(date)],
      logged: entries > 0,
      entries,
      kcal: round(totals.kcal, 0),
      kcalGoal: goal === null ? null : round(goal, 0),
      kcalVsGoal: goal === null || entries === 0 ? null : round(totals.kcal - goal, 0),
      proteinG: round(totals.proteinG),
      carbsG: round(totals.carbsG),
      fatG: round(totals.fatG),
      fiberG: round(totals.fiberG),
      sugarG: round(totals.sugarG),
      sodiumMg: round(totals.sodiumMg, 0),
      burnedKcal: round(this.burnedByDay.get(date) ?? 0, 0),
      waterMl: round(this.waterByDay.get(date) ?? 0, 0),
      weightKg: this.weightOn(date),
    };
  }

  rows(start: string, end: string): DayRow[] {
    return daysBetween(start, end).map((d) => this.row(d));
  }

  day(date: string) {
    const intakes = this.intakesOn(date);
    const tracked = this.trackedByDay.get(date);
    const totals = this.totalsOn(date);
    const meals = MEALS.map((meal) => {
      const items = intakes.filter((i) => i.type === meal);
      const sum = items.reduce((acc, i) => addInto(acc, nutrientsOf(i)), emptyNutrients());
      return {
        meal,
        kcal: round(sum.kcal, 0),
        proteinG: round(sum.proteinG),
        carbsG: round(sum.carbsG),
        fatG: round(sum.fatG),
        items: items.map((i) => {
          const n = nutrientsOf(i);
          return {
            intakeId: i.id,
            time: i.dateTime.slice(11, 16),
            food: foodLabel(i),
            amount: round(i.amount),
            unit: i.unit,
            source: i.meal.source ?? null,
            kcal: round(n.kcal, 0),
            proteinG: round(n.proteinG),
            carbsG: round(n.carbsG),
            fatG: round(n.fatG),
          };
        }),
      };
    });
    const activities = this.snapshot.activities
      .filter((a) => diaryDay(a.date, this.offset) === date)
      .map((a) => ({
        activityId: a.id,
        activity: a.physicalActivityDBO?.specificActivity || a.physicalActivityDBO?.description || 'Activity',
        durationMin: round(finite(a.duration), 0),
        burnedKcal: round(finite(a.burnedKcal), 0),
        importedFrom: a.externalId ? 'health store' : null,
      }));
    const water = this.snapshot.water
      .filter((w) => diaryDay(w.dateTime, this.offset) === date)
      .map((w) => ({ waterId: w.id, time: w.dateTime.slice(11, 16), ml: w.amountMl }));
    return {
      date,
      weekday: WEEKDAYS[weekday(date)],
      goals: tracked
        ? {
            kcal: round(finite(tracked.calorieGoal), 0),
            carbsG: tracked.carbsGoal == null ? null : round(tracked.carbsGoal),
            fatG: tracked.fatGoal == null ? null : round(tracked.fatGoal),
            proteinG: tracked.proteinGoal == null ? null : round(tracked.proteinGoal),
          }
        : null,
      totals: compact(totals),
      remainingKcal: tracked ? round(finite(tracked.calorieGoal) - totals.kcal, 0) : null,
      meals,
      activities,
      water: { totalMl: round(this.waterByDay.get(date) ?? 0, 0), entries: water },
      weightKg: this.weightOn(date),
      nutrientsVsReference: this.nutrientsVsReference(totals),
    };
  }

  nutrientsVsReference(totals: Nutrients) {
    const refs = this.snapshot.goals.nutrientReferences ?? {};
    return Object.entries(refs).map(([key, ref]) => {
      const field = REFERENCE_FIELDS[key];
      const amount = field ? totals[field] : 0;
      return {
        nutrient: key,
        amount: round(amount, ref.unit === 'µg' ? 2 : 1),
        reference: ref.amount,
        unit: ref.unit,
        basis: ref.basis,
        percentOfReference: ref.amount > 0 ? round((amount / ref.amount) * 100, 0) : null,
      };
    });
  }

  /** Averages over the days in the range that have any food logged. */
  summary(start: string, end: string) {
    const rows = this.rows(start, end);
    const logged = rows.filter((r) => r.logged);
    const withGoal = logged.filter((r) => r.kcalGoal !== null);
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const within = withGoal.filter((r) => Math.abs((r.kcal - r.kcalGoal!) / r.kcalGoal!) <= 0.1);
    const kcal = mean(logged.map((r) => r.kcal));
    const protein = mean(logged.map((r) => r.proteinG));
    const carbs = mean(logged.map((r) => r.carbsG));
    const fat = mean(logged.map((r) => r.fatG));
    const macroKcal = protein * 4 + carbs * 4 + fat * 9;
    const weights = rows.filter((r) => r.weightKg !== null);
    return {
      start,
      end,
      days: rows.length,
      daysLogged: logged.length,
      avgKcal: round(kcal, 0),
      avgKcalGoal: withGoal.length ? round(mean(withGoal.map((r) => r.kcalGoal!)), 0) : null,
      avgKcalVsGoal: withGoal.length ? round(mean(withGoal.map((r) => r.kcalVsGoal!)), 0) : null,
      daysWithin10PctOfGoal: within.length,
      daysOverGoal: withGoal.filter((r) => r.kcal > r.kcalGoal! * 1.1).length,
      daysUnderGoal: withGoal.filter((r) => r.kcal < r.kcalGoal! * 0.9).length,
      avgProteinG: round(protein),
      avgCarbsG: round(carbs),
      avgFatG: round(fat),
      avgFiberG: round(mean(logged.map((r) => r.fiberG))),
      avgSugarG: round(mean(logged.map((r) => r.sugarG))),
      avgSodiumMg: round(mean(logged.map((r) => r.sodiumMg)), 0),
      macroSplitPct: macroKcal
        ? {
            protein: round((protein * 4 * 100) / macroKcal, 0),
            carbs: round((carbs * 4 * 100) / macroKcal, 0),
            fat: round((fat * 9 * 100) / macroKcal, 0),
          }
        : null,
      totalBurnedKcal: round(rows.reduce((a, r) => a + r.burnedKcal, 0), 0),
      avgWaterMl: round(mean(rows.filter((r) => r.waterMl > 0).map((r) => r.waterMl)), 0),
      weightStartKg: weights[0]?.weightKg ?? null,
      weightEndKg: weights.at(-1)?.weightKg ?? null,
      weightChangeKg:
        weights.length >= 2 ? round(weights.at(-1)!.weightKg! - weights[0].weightKg!, 2) : null,
    };
  }

  /** [summary] per calendar week (Mon–Sun) or month inside the range. */
  periods(start: string, end: string, period: 'week' | 'month') {
    const buckets: [string, string][] = [];
    let cursor = start;
    while (cursor <= end) {
      let bucketEnd: string;
      if (period === 'week') {
        bucketEnd = addDays(cursor, 7 - weekday(cursor));
      } else {
        const [y, m] = cursor.split('-').map(Number);
        bucketEnd = addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1);
      }
      if (bucketEnd > end) bucketEnd = end;
      buckets.push([cursor, bucketEnd]);
      cursor = addDays(bucketEnd, 1);
    }
    return buckets.map(([s, e]) => this.summary(s, e));
  }

  weightTrend(start: string, end: string) {
    const points = this.snapshot.weights
      .map((w) => ({ date: w.date.slice(0, 10), kg: w.weightKg, note: w.note ?? null }))
      .filter((p) => p.date >= start && p.date <= end)
      .sort((a, b) => a.date.localeCompare(b.date));
    const withAverage = points.map((p) => {
      const windowStart = addDays(p.date, -6);
      const inWindow = points.filter((q) => q.date >= windowStart && q.date <= p.date);
      return { ...p, avg7dKg: round(inWindow.reduce((a, q) => a + q.kg, 0) / inWindow.length, 2) };
    });
    const slope = linearSlopePerDay(points.map((p) => [dayNumber(p.date), p.kg]));
    const target = this.snapshot.profile.targetWeightKg ?? null;
    const latest = withAverage.at(-1)?.avg7dKg ?? null;
    let projectedTargetDate: string | null = null;
    if (target !== null && latest !== null && slope !== null && slope !== 0) {
      const days = (target - latest) / slope;
      if (days > 0 && days < 3650) projectedTargetDate = addDays(points.at(-1)!.date, Math.round(days));
    }
    return {
      start,
      end,
      entries: withAverage,
      trendKgPerWeek: slope === null ? null : round(slope * 7, 2),
      latestAverageKg: latest,
      targetWeightKg: target,
      projectedTargetDate,
      note:
        'trendKgPerWeek is a least-squares fit over the range; avg7dKg averages the entries of the trailing 7 days.',
    };
  }

  /** Daily average of every nutrient over logged days, with references and top sources. */
  nutrientReport(start: string, end: string) {
    const days = daysBetween(start, end).filter((d) => this.intakesOn(d).length > 0);
    const sum = emptyNutrients();
    const byFood = new Map<string, Nutrients>();
    for (const d of days) {
      for (const i of this.intakesOn(d)) {
        const n = nutrientsOf(i);
        addInto(sum, n);
        const key = foodLabel(i);
        byFood.set(key, addInto(byFood.get(key) ?? emptyNutrients(), n));
      }
    }
    const avg = days.length ? scale(sum, 1 / days.length) : emptyNutrients();
    const topSources = (field: keyof Nutrients) =>
      [...byFood.entries()]
        .filter(([, n]) => n[field] > 0)
        .sort((a, b) => b[1][field] - a[1][field])
        .slice(0, 5)
        .map(([food, n]) => ({ food, sharePct: sum[field] ? round((n[field] / sum[field]) * 100, 0) : 0 }));
    return {
      start,
      end,
      daysLogged: days.length,
      dailyAverage: rounded(avg),
      versusReference: this.nutrientsVsReference(avg),
      topSources: Object.fromEntries(
        (['kcal', 'proteinG', 'fiberG', 'sugarG', 'saturatedFatG', 'sodiumMg', 'calciumMg', 'ironMg', 'potassiumMg'] as const).map(
          (f) => [f, topSources(f)],
        ),
      ),
      caveat:
        'Micronutrients are only as complete as the food records: many Open Food Facts products list no vitamins or minerals, so low values can mean missing data.',
    };
  }

  topFoods(start: string, end: string, by: keyof Nutrients | 'count', limit: number) {
    const byFood = new Map<string, { count: number; amount: number; unit: string; n: Nutrients }>();
    for (const i of this.intakesBetween(start, end)) {
      const key = foodLabel(i);
      const entry = byFood.get(key) ?? { count: 0, amount: 0, unit: i.meal.mealUnit === 'ml' ? 'ml' : 'g', n: emptyNutrients() };
      entry.count++;
      entry.amount += finite(i.amount);
      addInto(entry.n, nutrientsOf(i));
      byFood.set(key, entry);
    }
    return [...byFood.entries()]
      .sort((a, b) => (by === 'count' ? b[1].count - a[1].count : b[1].n[by] - a[1].n[by]))
      .slice(0, limit)
      .map(([food, e]) => ({
        food,
        timesLogged: e.count,
        totalAmount: `${round(e.amount, 0)} ${e.unit}`,
        totalKcal: round(e.n.kcal, 0),
        totalProteinG: round(e.n.proteinG),
        avgKcalPerEntry: round(e.n.kcal / e.count, 0),
      }));
  }

  mealPatterns(start: string, end: string) {
    const intakes = this.intakesBetween(start, end);
    const loggedDays = new Set(intakes.map((i) => diaryDay(i.dateTime, this.offset))).size || 1;
    const perMeal = MEALS.map((meal) => {
      const items = intakes.filter((i) => i.type === meal);
      const kcal = items.reduce((a, i) => a + nutrientsOf(i).kcal, 0);
      const timed = items.map((i) => minutesOfDay(i.dateTime)).filter((m) => m > 0);
      const median = timed.length ? timed.sort((a, b) => a - b)[Math.floor(timed.length / 2)] : null;
      return {
        meal,
        avgKcalPerLoggedDay: round(kcal / loggedDays, 0),
        entries: items.length,
        typicalTime: median === null ? null : `${String(Math.floor(median / 60)).padStart(2, '0')}:${String(median % 60).padStart(2, '0')}`,
      };
    });
    const rows = this.rows(start, end).filter((r) => r.logged);
    const byWeekday = [1, 2, 3, 4, 5, 6, 7].map((w) => {
      const rs = rows.filter((r) => weekday(r.date) === w);
      return {
        weekday: WEEKDAYS[w],
        daysLogged: rs.length,
        avgKcal: rs.length ? round(rs.reduce((a, r) => a + r.kcal, 0) / rs.length, 0) : null,
        avgKcalVsGoal: rs.filter((r) => r.kcalVsGoal !== null).length
          ? round(rs.reduce((a, r) => a + (r.kcalVsGoal ?? 0), 0) / rs.filter((r) => r.kcalVsGoal !== null).length, 0)
          : null,
      };
    });
    const hours = new Array(24).fill(0);
    for (const i of intakes) {
      const m = minutesOfDay(i.dateTime);
      if (m > 0) hours[Math.floor(m / 60)] += nutrientsOf(i).kcal;
    }
    return {
      start,
      end,
      perMeal,
      byWeekday,
      kcalByHourOfDay: hours.map((k, h) => ({ hour: h, kcal: round(k, 0) })).filter((x) => x.kcal > 0),
      note: 'Entries logged to a past day without a time are excluded from time-of-day figures.',
    };
  }

  searchEntries(opts: { query?: string; start?: string; end?: string; meal?: string; limit: number }) {
    const q = opts.query?.toLowerCase().trim();
    return this.snapshot.intakes
      .filter((i) => {
        const d = diaryDay(i.dateTime, this.offset);
        if (opts.start && d < opts.start) return false;
        if (opts.end && d > opts.end) return false;
        if (opts.meal && i.type !== opts.meal) return false;
        if (q && !foodLabel(i).toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.dateTime.localeCompare(a.dateTime))
      .slice(0, opts.limit)
      .map((i) => ({
        intakeId: i.id,
        date: diaryDay(i.dateTime, this.offset),
        time: i.dateTime.slice(11, 16),
        meal: i.type,
        food: foodLabel(i),
        amount: round(i.amount),
        unit: i.unit,
        nutrients: compact(nutrientsOf(i)),
      }));
  }

  fasting(limit: number) {
    return [...this.snapshot.fasting]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit)
      .map((f) => {
        const endIso = f.completedAt ?? f.cancelledAt ?? null;
        return {
          fastingId: f.id,
          startedAt: f.startedAt.slice(0, 16),
          targetHours: round(f.targetDurationMinutes / 60),
          endedAt: endIso?.slice(0, 16) ?? null,
          outcome: f.completedAt ? 'completed' : f.cancelledAt ? 'cancelled' : 'in progress',
          actualHours: endIso ? round(isoMinutesBetween(f.startedAt, endIso) / 60) : null,
        };
      });
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function isoMinutesBetween(a: string, b: string): number {
  const t = (iso: string) => dayNumber(iso.slice(0, 10)) * 1440 + minutesOfDay(iso);
  return t(b) - t(a);
}

/** Least-squares slope (y per x), or null with fewer than two distinct x. */
export function linearSlopePerDay(points: [number, number][]): number | null {
  if (points.length < 2) return null;
  const n = points.length;
  const mx = points.reduce((a, p) => a + p[0], 0) / n;
  const my = points.reduce((a, p) => a + p[1], 0) / n;
  let num = 0;
  let den = 0;
  for (const [x, y] of points) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}
