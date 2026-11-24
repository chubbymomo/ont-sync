/**
 * The snapshot the app uploads: every stored record of the active profile,
 * verbatim from the app's Hive DBOs (`toJson`), plus the profile and goals
 * as the app itself computes them. Schema version 1.
 *
 * Dates arrive as Dart `DateTime.toIso8601String()` — local wall-clock time
 * without an offset (e.g. "2026-11-24T08:30:00.000"). They are treated as
 * naive local times throughout: never passed through `new Date()`, which
 * would reinterpret them in the server's zone.
 */

export interface Nutriments100 {
  energyKcal100?: number | null;
  carbohydrates100?: number | null;
  fat100?: number | null;
  proteins100?: number | null;
  sugars100?: number | null;
  saturatedFat100?: number | null;
  fiber100?: number | null;
  monounsaturatedFat100?: number | null;
  polyunsaturatedFat100?: number | null;
  transFat100?: number | null;
  cholesterol100?: number | null; // mg
  sodium100?: number | null; // mg
  potassium100?: number | null; // mg
  magnesium100?: number | null; // mg
  calcium100?: number | null; // mg
  iron100?: number | null; // mg
  zinc100?: number | null; // mg
  phosphorus100?: number | null; // mg
  vitaminA100?: number | null; // µg RAE
  vitaminC100?: number | null; // mg
  vitaminD100?: number | null; // µg
  vitaminB6100?: number | null; // mg
  vitaminB12100?: number | null; // µg
  niacin100?: number | null; // mg
}

export interface MealRecord {
  code?: string | null;
  name?: string | null;
  brands?: string | null;
  mealQuantity?: string | null;
  mealUnit?: string | null;
  servingQuantity?: number | null;
  servingUnit?: string | null;
  servingSize?: string | null;
  source?: string | null;
  nutriments: Nutriments100;
  backendSource?: string | null;
  [key: string]: unknown;
}

export interface IntakeRecord {
  id: string;
  /** Display unit; [amount] is always in grams or millilitres. */
  unit: string;
  amount: number;
  type: 'breakfast' | 'lunch' | 'dinner' | 'snack' | string;
  meal: MealRecord;
  dateTime: string;
}

export interface ActivityRecord {
  id: string;
  duration: number;
  burnedKcal: number;
  date: string;
  physicalActivityDBO?: {
    code?: string;
    specificActivity?: string;
    description?: string;
    mets?: number;
    type?: string;
  };
  externalId?: string | null;
  sourceReportedKcal?: number | null;
  [key: string]: unknown;
}

export interface TrackedDayRecord {
  day: string;
  calorieGoal: number;
  caloriesTracked: number;
  carbsGoal?: number | null;
  carbsTracked?: number | null;
  fatGoal?: number | null;
  fatTracked?: number | null;
  proteinGoal?: number | null;
  proteinTracked?: number | null;
  [key: string]: unknown;
}

export interface WeightRecord {
  date: string;
  weightKg: number;
  note?: string | null;
}

export interface WaterRecord {
  id: string;
  dateTime: string;
  amountMl: number;
}

export interface FastingRecord {
  id: string;
  startedAt: string;
  targetDurationMinutes: number;
  completedAt?: string | null;
  cancelledAt?: string | null;
}

export interface RecipeRecord {
  id: string;
  name: string;
  description?: string | null;
  ingredients: {
    snapshotMeal: MealRecord;
    amount: number;
    unit: string;
    convertedAmountG: number;
  }[];
  totalWeightG: number;
  aggregatedNutrimentsPer100: Nutriments100;
  servingsCount?: number | null;
  tags?: string[] | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface NutrientReference {
  amount: number;
  unit: string;
  basis: string;
}

export interface Snapshot {
  schema: 1;
  generatedAt: string;
  app?: { version?: string; profileName?: string };
  profile: {
    birthday?: string;
    ageYears?: number;
    heightCm?: number;
    weightKg?: number;
    gender?: string;
    weightGoal?: string;
    activityLevel?: string;
    weeklyWeightGoalKg?: number | null;
    targetWeightKg?: number | null;
    caloriesProfile?: string | null;
    caloriesTaperEnabled?: boolean;
    tdeeKcal?: number;
    bmi?: number;
  };
  goals: {
    todayKcalGoal?: number;
    todayCarbsGoalG?: number;
    todayFatGoalG?: number;
    todayProteinGoalG?: number;
    carbsPct?: number;
    fatPct?: number;
    proteinPct?: number;
    kcalAdjustment?: number;
    waterGoalMl?: number;
    mealSharesPct?: Record<string, number>;
    goalSchedule?: {
      fixedGoalEnabled: boolean;
      fixedKcalGoal?: number | null;
      weekdayAdjustmentsKcal?: Record<string, number>;
      creditActivityKcal: boolean;
    };
    nutrientReferences?: Record<string, NutrientReference>;
  };
  settings?: {
    usesKilojoules?: boolean;
    bodyWeightUnit?: string;
    dayStartOffsetMinutes?: number;
  };
  intakes: IntakeRecord[];
  activities: ActivityRecord[];
  trackedDays: TrackedDayRecord[];
  weights: WeightRecord[];
  water: WaterRecord[];
  fasting: FastingRecord[];
  recipes: RecipeRecord[];
  customFoods: MealRecord[];
  favourites: { meal: MealRecord; addedAt?: string }[];
}

const COLLECTIONS = [
  'intakes',
  'activities',
  'trackedDays',
  'weights',
  'water',
  'fasting',
  'recipes',
  'customFoods',
  'favourites',
] as const;

export type CollectionName = (typeof COLLECTIONS)[number];
export const collectionNames: readonly CollectionName[] = COLLECTIONS;

/** Throws with a readable message when [raw] is not a v1 snapshot. */
export function parseSnapshot(raw: unknown): Snapshot {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('snapshot must be a JSON object');
  }
  const s = raw as Record<string, unknown>;
  if (s.schema !== 1) throw new Error(`unsupported snapshot schema ${String(s.schema)}`);
  if (typeof s.generatedAt !== 'string') throw new Error('generatedAt missing');
  for (const name of COLLECTIONS) {
    if (s[name] === undefined) s[name] = [];
    if (!Array.isArray(s[name])) throw new Error(`${name} must be an array`);
  }
  s.profile ??= {};
  s.goals ??= {};
  return s as unknown as Snapshot;
}

/** "YYYY-MM-DD" of a naive ISO timestamp, without zone conversion. */
export function datePart(iso: string): string {
  return iso.slice(0, 10);
}

/** Minutes after midnight of a naive ISO timestamp. */
export function minutesOfDay(iso: string): number {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/**
 * The diary day an entry is filed under, mirroring the app's
 * `DayBoundaryCalc.dayKeyOf`: an exact local midnight is a day label and
 * stays put; any other moment is shifted back by the day-start offset.
 */
export function diaryDay(iso: string, offsetMinutes = 0): string {
  const time = /T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/.exec(iso);
  const isLabel = !time || (time[1] === '00' && time[2] === '00' && time[3] === '00' && !/[1-9]/.test(time[4] ?? ''));
  if (isLabel || offsetMinutes <= 0) return datePart(iso);
  if (minutesOfDay(iso) >= offsetMinutes) return datePart(iso);
  return addDays(datePart(iso), -1);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 1 = Monday … 7 = Sunday, as Dart's `DateTime.weekday`. */
export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
