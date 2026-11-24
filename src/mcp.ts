import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { Diary, nutrientKeys, round, type Nutrients } from './analytics.js';
import type { Store } from './db.js';
import type { FoodCandidate, FoodSearch } from './foods.js';
import { addDays, collectionNames, diaryDay, parseSnapshot, type CollectionName } from './snapshot.js';

export interface McpDeps {
  store: Store;
  foods: FoodSearch;
  /** "YYYY-MM-DD" in the owner's time zone. */
  today: () => string;
}

const LB_PER_KG = 2.2046226218;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const time = z.string().regex(/^\d{2}:\d{2}$/, 'HH:MM');
const meal = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }],
});
const fail = (message: string) => ({ ...text(message), isError: true });

const nutrimentsShape = z
  .object({
    energyKcal100: z.number().nonnegative(),
    proteins100: z.number().nonnegative().optional(),
    carbohydrates100: z.number().nonnegative().optional(),
    fat100: z.number().nonnegative().optional(),
    sugars100: z.number().nonnegative().optional(),
    saturatedFat100: z.number().nonnegative().optional(),
    fiber100: z.number().nonnegative().optional(),
    sodium100: z.number().nonnegative().optional().describe('mg per 100'),
    potassium100: z.number().nonnegative().optional().describe('mg per 100'),
    calcium100: z.number().nonnegative().optional().describe('mg per 100'),
    iron100: z.number().nonnegative().optional().describe('mg per 100'),
    magnesium100: z.number().nonnegative().optional().describe('mg per 100'),
    cholesterol100: z.number().nonnegative().optional().describe('mg per 100'),
    vitaminC100: z.number().nonnegative().optional().describe('mg per 100'),
    vitaminD100: z.number().nonnegative().optional().describe('µg per 100'),
    vitaminB12100: z.number().nonnegative().optional().describe('µg per 100'),
  })
  .describe('Nutrients per 100 g (or 100 ml). Masses in grams unless noted.');

const customFood = z.object({
  name: z.string().min(1),
  brands: z.string().optional(),
  unit: z.enum(['g', 'ml']).default('g'),
  servingQuantity: z.number().positive().optional().describe('Grams (or ml) in one serving'),
  servingSize: z.string().optional().describe('Label for one serving, e.g. "1 bar (45 g)"'),
  nutrimentsPer100: nutrimentsShape,
});

type CustomFood = z.infer<typeof customFood>;

/** The food payload the app turns into a MealEntity. */
function foodPayload(food: FoodCandidate | CustomFood, source?: string) {
  const c = food as Partial<FoodCandidate>;
  return {
    name: food.name,
    brands: food.brands ?? null,
    code: c.barcode ?? c.ref ?? null,
    source: source ?? c.source ?? 'custom',
    unit: food.unit,
    servingQuantity: food.servingQuantity ?? null,
    servingSize: food.servingSize ?? null,
    nutrimentsPer100: food.nutrimentsPer100,
  };
}

export function buildMcpServer(deps: McpDeps): McpServer {
  const { store, foods } = deps;
  let cache: { receivedAt: string; diary: Diary } | null = null;

  const diary = (): Diary | null => {
    const latest = store.latestSnapshot();
    if (!latest) return null;
    if (cache?.receivedAt !== latest.receivedAt) {
      cache = { receivedAt: latest.receivedAt, diary: new Diary(parseSnapshot(JSON.parse(latest.json))) };
    }
    return cache.diary;
  };
  const noData = fail('No data yet: the app has not synced. In ONT Willey: Settings → Server sync → Sync now.');

  const range = (d: Diary, start?: string, end?: string, defaultDays = 30) => {
    const e = end ?? deps.today();
    const s = start ?? addDays(e, -(defaultDays - 1));
    return s <= e ? [s, e] : [e, s];
  };

  const queued = (kind: string, payload: Record<string, unknown>, summary: string) => {
    const item = store.enqueue(kind, payload, summary);
    return text({
      queued: true,
      changeId: item.id,
      summary,
      note: 'Queued for the app. It is applied on the next sync (when the app opens, after any change, or in the background roughly every 15 minutes). Check with list_pending_changes.',
    });
  };

  const server = new McpServer(
    { name: 'opennutritracker', version: '0.1.0' },
    {
      instructions:
        "Owner's personal nutrition diary from the OpenNutriTracker app (food, macros, micronutrients, calorie goals, weight, water, workouts, fasting, recipes). " +
        'Start with get_overview. Dates are YYYY-MM-DD diary days. Energy in kcal, masses in g unless a field says mg/µg. ' +
        'Write tools queue a change the phone applies on its next sync; always tell the user it is queued, and confirm food amounts before logging when unsure. ' +
        'This is self-tracking data, not medical advice.',
    },
  );

  const read = { readOnlyHint: true, openWorldHint: false } as const;
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

  // ---- reads -----------------------------------------------------------

  server.registerTool(
    'get_overview',
    {
      title: 'Overview',
      description: 'Profile, current goals, goal schedule, data coverage, today so far, last sync, pending changes. Call first.',
      annotations: read,
    },
    async () => {
      const d = diary();
      const latest = store.latestSnapshot();
      if (!d || !latest) return noData;
      const s = d.snapshot;
      const today = deps.today();
      return text({
        today,
        lastSync: { receivedAt: latest.receivedAt, generatedOnPhoneAt: s.generatedAt, appVersion: s.app?.version ?? null },
        profile: s.profile,
        goals: s.goals,
        settings: s.settings ?? {},
        coverage: {
          ...d.coverage,
          foodEntries: s.intakes.length,
          weighIns: s.weights.length,
          waterEntries: s.water.length,
          activities: s.activities.length,
          fastingSessions: s.fasting.length,
          recipes: s.recipes.length,
          customFoods: s.customFoods.length,
          favourites: s.favourites.length,
        },
        todaySoFar: d.row(today),
        last7Days: d.summary(addDays(today, -6), today),
        pendingChanges: store.inbox('pending').length,
      });
    },
  );

  server.registerTool(
    'get_day',
    {
      title: 'One day in detail',
      description: 'Every food entry by meal with macros, totals (all nutrients), goal and remaining kcal, micronutrients vs reference, workouts, water, weight.',
      inputSchema: { date: date.optional().describe('Defaults to today') },
      annotations: read,
    },
    async ({ date: day }) => {
      const d = diary();
      return d ? text(d.day(day ?? deps.today())) : noData;
    },
  );

  server.registerTool(
    'get_days',
    {
      title: 'Day-by-day table',
      description: 'One row per day: kcal vs goal, protein/carbs/fat, fiber, sugar, sodium, burned kcal, water, weight. Up to 400 days.',
      inputSchema: { start: date.optional(), end: date.optional().describe('Defaults to today; start defaults to 30 days before') },
      annotations: read,
    },
    async ({ start, end }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end);
      const rows = d.rows(s, e);
      return rows.length > 400 ? fail('Range too long; use at most 400 days or get_trends.') : text(rows);
    },
  );

  server.registerTool(
    'get_trends',
    {
      title: 'Trends by week or month',
      description: 'Per week (Mon–Sun) or month: average kcal and goal, adherence (days within ±10%, over, under), macros and split, fiber, sugar, sodium, burned kcal, water, weight change. Plus a total over the range.',
      inputSchema: {
        start: date.optional(),
        end: date.optional(),
        period: z.enum(['week', 'month']).default('week'),
      },
      annotations: read,
    },
    async ({ start, end, period }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end, period === 'week' ? 84 : 365);
      return text({ overall: d.summary(s, e), periods: d.periods(s, e, period) });
    },
  );

  server.registerTool(
    'get_weight_trend',
    {
      title: 'Weight history and trend',
      description: 'Weigh-ins with a trailing 7-day average, least-squares trend in kg/week, target weight and projected date to reach it.',
      inputSchema: { start: date.optional(), end: date.optional(), unit: z.enum(['kg', 'lb']).default('kg') },
      annotations: read,
    },
    async ({ start, end, unit }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end, 180);
      const t = d.weightTrend(s, e);
      if (unit === 'kg') return text(t);
      const lb = (kg: number | null) => (kg === null ? null : round(kg * LB_PER_KG, 1));
      return text({
        ...t,
        unit: 'lb',
        entries: t.entries.map((p) => ({ date: p.date, lb: lb(p.kg), avg7dLb: lb(p.avg7dKg), note: p.note })),
        trendLbPerWeek: t.trendKgPerWeek === null ? null : round(t.trendKgPerWeek * LB_PER_KG, 2),
        latestAverageLb: lb(t.latestAverageKg),
        targetWeightLb: lb(t.targetWeightKg),
      });
    },
  );

  server.registerTool(
    'get_nutrient_report',
    {
      title: 'Nutrient report',
      description: 'Daily averages of all 24 tracked nutrients over logged days, versus the app’s age/sex reference values, with the top food sources of key nutrients.',
      inputSchema: { start: date.optional(), end: date.optional() },
      annotations: read,
    },
    async ({ start, end }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end);
      return text(d.nutrientReport(s, e));
    },
  );

  server.registerTool(
    'get_top_foods',
    {
      title: 'Most-eaten foods',
      description: 'Foods ranked by how often they were logged or by their total contribution to a nutrient.',
      inputSchema: {
        start: date.optional(),
        end: date.optional(),
        by: z.enum(['count', ...(nutrientKeys as [keyof Nutrients, ...(keyof Nutrients)[]])]).default('kcal'),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: read,
    },
    async ({ start, end, by, limit }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end, 90);
      return text({ start: s, end: e, by, foods: d.topFoods(s, e, by, limit) });
    },
  );

  server.registerTool(
    'get_meal_patterns',
    {
      title: 'Meal and timing patterns',
      description: 'Average kcal per meal slot and typical times, weekday-by-weekday intake vs goal, kcal by hour of day.',
      inputSchema: { start: date.optional(), end: date.optional() },
      annotations: read,
    },
    async ({ start, end }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end, 60);
      return text(d.mealPatterns(s, e));
    },
  );

  server.registerTool(
    'search_entries',
    {
      title: 'Search food log',
      description: 'Find logged food entries by name, date range or meal; newest first. Returns intakeIds for update/delete.',
      inputSchema: {
        query: z.string().optional(),
        start: date.optional(),
        end: date.optional(),
        meal: meal.optional(),
        limit: z.number().int().min(1).max(500).default(50),
      },
      annotations: read,
    },
    async (args) => {
      const d = diary();
      return d ? text(d.searchEntries(args)) : noData;
    },
  );

  server.registerTool(
    'get_activities',
    {
      title: 'Workouts and activities',
      description: 'Logged and health-store-imported activities with duration and burned kcal.',
      inputSchema: { start: date.optional(), end: date.optional() },
      annotations: read,
    },
    async ({ start, end }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end, 90);
      const items = d.snapshot.activities
        .map((a) => ({ ...a, day: diaryDay(a.date, d.offset) }))
        .filter((a) => a.day >= s && a.day <= e)
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((a) => ({
          activityId: a.id,
          date: a.day,
          activity: a.physicalActivityDBO?.specificActivity || a.physicalActivityDBO?.description || 'Activity',
          category: a.physicalActivityDBO?.description ?? null,
          durationMin: round(a.duration, 0),
          burnedKcal: round(a.burnedKcal, 0),
          reportedByDeviceKcal: a.sourceReportedKcal ?? null,
          importedFromHealthStore: Boolean(a.externalId),
        }));
      return text({ start: s, end: e, count: items.length, totalBurnedKcal: round(items.reduce((x, a) => x + a.burnedKcal, 0), 0), items });
    },
  );

  server.registerTool(
    'get_water',
    {
      title: 'Water intake',
      description: 'Daily water totals against the water goal.',
      inputSchema: { start: date.optional(), end: date.optional() },
      annotations: read,
    },
    async ({ start, end }) => {
      const d = diary();
      if (!d) return noData;
      const [s, e] = range(d, start, end);
      return text({ goalMl: d.snapshot.goals.waterGoalMl ?? null, days: d.rows(s, e).map((r) => ({ date: r.date, ml: r.waterMl })) });
    },
  );

  server.registerTool(
    'get_fasting_history',
    {
      title: 'Fasting sessions',
      description: 'Fasting timer sessions: start, target, end, outcome, actual hours.',
      inputSchema: { limit: z.number().int().min(1).max(500).default(50) },
      annotations: read,
    },
    async ({ limit }) => {
      const d = diary();
      return d ? text(d.fasting(limit)) : noData;
    },
  );

  server.registerTool(
    'list_recipes',
    {
      title: 'Recipes',
      description: 'Saved recipes with servings, weight and per-serving macros. Use get_recipe for ingredients.',
      annotations: read,
    },
    async () => {
      const d = diary();
      if (!d) return noData;
      return text(
        d.snapshot.recipes.map((r) => {
          const n = r.aggregatedNutrimentsPer100 ?? {};
          const servings = r.servingsCount && r.servingsCount > 0 ? r.servingsCount : 1;
          const perServing = (v?: number | null) => round(((v ?? 0) * r.totalWeightG) / 100 / servings, 1);
          return {
            recipeId: r.id,
            name: r.name,
            tags: r.tags ?? [],
            servings,
            totalWeightG: round(r.totalWeightG, 0),
            ingredients: r.ingredients.length,
            perServing: {
              kcal: perServing(n.energyKcal100),
              proteinG: perServing(n.proteins100),
              carbsG: perServing(n.carbohydrates100),
              fatG: perServing(n.fat100),
            },
          };
        }),
      );
    },
  );

  server.registerTool(
    'get_recipe',
    {
      title: 'Recipe detail',
      description: 'A recipe with every ingredient and amount and its nutrients per 100 g.',
      inputSchema: { recipeId: z.string() },
      annotations: read,
    },
    async ({ recipeId }) => {
      const d = diary();
      if (!d) return noData;
      const r = d.snapshot.recipes.find((x) => x.id === recipeId);
      if (!r) return fail(`No recipe ${recipeId}; see list_recipes.`);
      return text({
        ...r,
        ingredients: r.ingredients.map((i) => ({
          food: i.snapshotMeal.name,
          brands: i.snapshotMeal.brands ?? null,
          amount: i.amount,
          unit: i.unit,
          grams: round(i.convertedAmountG, 1),
          kcal: round(((i.snapshotMeal.nutriments?.energyKcal100 ?? 0) * i.convertedAmountG) / 100, 0),
        })),
      });
    },
  );

  server.registerTool(
    'list_custom_foods',
    {
      title: 'Custom foods and favourites',
      description: "The owner's own food templates and starred favourites, with nutrients per 100.",
      annotations: read,
    },
    async () => {
      const d = diary();
      if (!d) return noData;
      const brief = (m: { name?: string | null; brands?: string | null; mealUnit?: string | null; servingQuantity?: number | null; servingSize?: string | null; nutriments: object; code?: string | null }) => ({
        name: m.name,
        brands: m.brands ?? null,
        code: m.code ?? null,
        unit: m.mealUnit ?? 'g',
        servingQuantity: m.servingQuantity ?? null,
        servingSize: m.servingSize ?? null,
        nutrimentsPer100: m.nutriments,
      });
      return text({
        customFoods: d.snapshot.customFoods.map(brief),
        favourites: d.snapshot.favourites.map((f) => ({ ...brief(f.meal), addedAt: f.addedAt ?? null })),
      });
    },
  );

  server.registerTool(
    'get_raw_records',
    {
      title: 'Raw records',
      description: 'Escape hatch: the app’s stored records verbatim for one collection, optionally filtered to a diary-day range. Paged.',
      inputSchema: {
        collection: z.enum(collectionNames as [CollectionName, ...CollectionName[]]),
        start: date.optional(),
        end: date.optional(),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(500).default(100),
      },
      annotations: read,
    },
    async ({ collection, start, end, offset, limit }) => {
      const d = diary();
      if (!d) return noData;
      const dateOf = (r: Record<string, any>): string | null =>
        r.dateTime ?? r.date ?? r.day ?? r.startedAt ?? r.addedAt ?? r.createdAt ?? null;
      const all = (d.snapshot[collection] as Record<string, any>[]).filter((r) => {
        const iso = dateOf(r);
        if (!iso || (!start && !end)) return true;
        const day = diaryDay(iso, d.offset);
        return (!start || day >= start) && (!end || day <= end);
      });
      return text({ collection, total: all.length, offset, records: all.slice(offset, offset + limit) });
    },
  );

  server.registerTool(
    'search_food_database',
    {
      title: 'Search food databases',
      description: 'Search Open Food Facts (branded/packaged) and USDA FoodData Central (generic and branded) by name. Returns refs to pass to log_food.',
      inputSchema: {
        query: z.string().min(2),
        source: z.enum(['all', 'off', 'fdc']).default('all'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, source, limit }) => text(await foods.search(query, source, limit)),
  );

  server.registerTool(
    'lookup_barcode',
    {
      title: 'Look up a barcode',
      description: 'A product by EAN/UPC barcode from Open Food Facts, falling back to USDA branded foods.',
      inputSchema: { barcode: z.string().min(6) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ barcode }) => {
      const found = await foods.byBarcode(barcode);
      return found ? text(found) : fail(`No product found for ${barcode}.`);
    },
  );

  server.registerTool(
    'list_pending_changes',
    {
      title: 'Queued changes',
      description: 'Changes queued for the app and what happened to them (pending, applied, failed, cancelled).',
      inputSchema: { status: z.enum(['pending', 'applied', 'failed', 'cancelled']).optional() },
      annotations: read,
    },
    async ({ status }) =>
      text(store.inbox(status, 100).map((i) => ({ changeId: i.id, kind: i.kind, summary: i.summary, status: i.status, result: i.result, queuedAt: i.createdAt, updatedAt: i.updatedAt }))),
  );

  // ---- writes (queued for the app) ---------------------------------------

  server.registerTool(
    'log_food',
    {
      title: 'Log a food',
      description:
        'Queue a food entry. Give either foodRef (from search_food_database / lookup_barcode) or food (custom nutrients per 100 g/ml, e.g. estimated from a photo or label). Amount is in grams/ml, or servings when unit is "serving".',
      inputSchema: {
        foodRef: z.string().optional(),
        food: customFood.optional(),
        amount: z.number().positive(),
        unit: z.enum(['g', 'ml', 'serving']).default('g'),
        meal,
        date: date.optional().describe('Defaults to today'),
        time: time.optional(),
      },
      annotations: write,
    },
    async ({ foodRef, food, amount, unit, meal: slot, date: day, time: at }) => {
      let resolved: FoodCandidate | CustomFood | null = food ?? null;
      if (!resolved && foodRef) resolved = await foods.byRef(foodRef);
      if (!resolved) return fail('Give a food, or a foodRef from search_food_database.');
      let grams = amount;
      if (unit === 'serving') {
        if (!resolved.servingQuantity) return fail(`${resolved.name} has no serving size; give grams instead.`);
        grams = amount * resolved.servingQuantity;
      }
      const kcal = round(((resolved.nutrimentsPer100.energyKcal100 ?? 0) * grams) / 100, 0);
      const target = day ?? deps.today();
      return queued(
        'log_food',
        { food: foodPayload(resolved, food ? 'custom' : undefined), amountBase: grams, displayUnit: unit === 'serving' ? 'serving' : resolved.unit, meal: slot, date: target, time: at ?? null },
        `${round(grams, 0)} ${resolved.unit} ${resolved.name} (${kcal} kcal) to ${slot} on ${target}`,
      );
    },
  );

  server.registerTool(
    'log_recipe',
    {
      title: 'Log a recipe',
      description: 'Queue a saved recipe as a food entry, by servings or grams.',
      inputSchema: {
        recipeId: z.string(),
        servings: z.number().positive().optional(),
        grams: z.number().positive().optional(),
        meal,
        date: date.optional(),
        time: time.optional(),
      },
      annotations: write,
    },
    async ({ recipeId, servings, grams, meal: slot, date: day, time: at }) => {
      const d = diary();
      if (!d) return noData;
      const r = d.snapshot.recipes.find((x) => x.id === recipeId);
      if (!r) return fail(`No recipe ${recipeId}.`);
      const perServing = r.totalWeightG / (r.servingsCount && r.servingsCount > 0 ? r.servingsCount : 1);
      const g = grams ?? (servings ?? 1) * perServing;
      const target = day ?? deps.today();
      return queued('log_recipe', { recipeId, amountBase: g, meal: slot, date: target, time: at ?? null }, `${round(g, 0)} g of ${r.name} to ${slot} on ${target}`);
    },
  );

  server.registerTool(
    'update_food_entry',
    {
      title: 'Change a food entry',
      description: 'Queue a new amount (grams/ml) for a logged entry. Find intakeIds with get_day or search_entries.',
      inputSchema: { intakeId: z.string(), amountBase: z.number().positive().describe('New amount in g or ml') },
      annotations: write,
    },
    async ({ intakeId, amountBase }) => {
      const d = diary();
      const entry = d?.snapshot.intakes.find((i) => i.id === intakeId);
      if (!entry) return fail(`No entry ${intakeId} in the last sync.`);
      return queued('update_intake', { intakeId, amountBase }, `${entry.meal.name}: ${round(entry.amount, 0)} → ${round(amountBase, 0)}`);
    },
  );

  server.registerTool(
    'delete_entry',
    {
      title: 'Delete an entry',
      description: 'Queue deletion of a food entry, water entry, activity, or the weigh-in of a day.',
      inputSchema: {
        kind: z.enum(['food', 'water', 'activity', 'weight']),
        id: z.string().optional().describe('intakeId / waterId / activityId'),
        date: date.optional().describe('For kind "weight"'),
      },
      annotations: { ...write, destructiveHint: true },
    },
    async ({ kind, id, date: day }) => {
      if (kind === 'weight' ? !day : !id) return fail(kind === 'weight' ? 'Give the date of the weigh-in.' : 'Give the id.');
      return queued('delete_entry', { kind, id: id ?? null, date: day ?? null }, `delete ${kind} ${id ?? day}`);
    },
  );

  server.registerTool(
    'log_weight',
    {
      title: 'Log a weigh-in',
      description: 'Queue a body weight for a day (one per day; replaces that day’s entry).',
      inputSchema: { weight: z.number().positive(), unit: z.enum(['kg', 'lb']).default('kg'), date: date.optional(), note: z.string().optional() },
      annotations: write,
    },
    async ({ weight, unit, date: day, note }) => {
      const kg = unit === 'lb' ? weight / LB_PER_KG : weight;
      if (kg < 20 || kg > 400) return fail('That weight looks wrong.');
      const target = day ?? deps.today();
      return queued('log_weight', { date: target, weightKg: kg, note: note ?? null }, `${weight} ${unit} on ${target}`);
    },
  );

  server.registerTool(
    'log_water',
    {
      title: 'Log water',
      description: 'Queue a water entry in ml.',
      inputSchema: { amountMl: z.number().int().positive().max(5000), date: date.optional(), time: time.optional() },
      annotations: write,
    },
    async ({ amountMl, date: day, time: at }) => {
      const target = day ?? deps.today();
      return queued('log_water', { amountMl, date: target, time: at ?? null }, `${amountMl} ml water on ${target}`);
    },
  );

  server.registerTool(
    'log_activity',
    {
      title: 'Log an activity',
      description: 'Queue a custom activity with its duration and burned kcal.',
      inputSchema: { name: z.string().min(1), durationMin: z.number().positive(), burnedKcal: z.number().nonnegative(), date: date.optional() },
      annotations: write,
    },
    async ({ name, durationMin, burnedKcal, date: day }) => {
      const target = day ?? deps.today();
      return queued('log_activity', { name, durationMin, burnedKcal, date: target }, `${name} ${durationMin} min (${burnedKcal} kcal) on ${target}`);
    },
  );

  server.registerTool(
    'create_custom_food',
    {
      title: 'Save a custom food',
      description: 'Queue a reusable custom food (e.g. from a nutrition label or a photo estimate).',
      inputSchema: { food: customFood },
      annotations: write,
    },
    async ({ food }) => queued('create_custom_food', { food: foodPayload(food, 'custom') }, `custom food ${food.name}`),
  );

  server.registerTool(
    'create_recipe',
    {
      title: 'Save a recipe',
      description: 'Queue a recipe built from database foods (foodRef) and/or custom foods, with amounts in grams/ml.',
      inputSchema: {
        name: z.string().min(1),
        description: z.string().optional(),
        servings: z.number().int().positive().default(1),
        ingredients: z
          .array(z.object({ foodRef: z.string().optional(), food: customFood.optional(), amountBase: z.number().positive() }))
          .min(1),
      },
      annotations: write,
    },
    async ({ name, description, servings, ingredients }) => {
      const resolved = [];
      for (const ing of ingredients) {
        const f = ing.food ?? (ing.foodRef ? await foods.byRef(ing.foodRef) : null);
        if (!f) return fail(`Could not resolve ingredient ${ing.foodRef ?? '(no food)'}.`);
        resolved.push({ food: foodPayload(f, ing.food ? 'custom' : undefined), amountBase: ing.amountBase });
      }
      return queued('create_recipe', { name, description: description ?? null, servings, ingredients: resolved }, `recipe ${name} (${resolved.length} ingredients)`);
    },
  );

  server.registerTool(
    'set_goal_schedule',
    {
      title: 'Set calorie goal schedule',
      description:
        'Queue the calorie goal schedule: a fixed daily goal (or the calculated one), per-weekday adjustments (1=Mon … 7=Sun, signed kcal), and whether exercise raises the goal. Omitted fields keep their current value.',
      inputSchema: {
        fixedGoalEnabled: z.boolean().optional(),
        fixedKcalGoal: z.number().min(500).max(10000).optional(),
        weekdayAdjustmentsKcal: z.record(z.string().regex(/^[1-7]$/), z.number().min(-3000).max(3000)).optional(),
        creditActivityKcal: z.boolean().optional(),
      },
      annotations: write,
    },
    async (args) => queued('set_goal_schedule', args, `goal schedule ${JSON.stringify(args)}`),
  );

  server.registerTool(
    'set_macro_split',
    {
      title: 'Set macro split',
      description: 'Queue the share of daily calories from carbs, protein and fat (percent, summing to 100).',
      inputSchema: { carbsPct: z.number().min(5).max(90), proteinPct: z.number().min(5).max(90), fatPct: z.number().min(5).max(90) },
      annotations: write,
    },
    async (args) =>
      Math.round(args.carbsPct + args.proteinPct + args.fatPct) !== 100
        ? fail('The three percentages must sum to 100.')
        : queued('set_macro_split', args, `macros C${args.carbsPct}/P${args.proteinPct}/F${args.fatPct}`),
  );

  server.registerTool(
    'set_water_goal',
    {
      title: 'Set water goal',
      description: 'Queue the daily water goal in ml.',
      inputSchema: { goalMl: z.number().int().min(100).max(10000) },
      annotations: write,
    },
    async ({ goalMl }) => queued('set_water_goal', { goalMl }, `water goal ${goalMl} ml`),
  );

  server.registerTool(
    'cancel_pending_change',
    {
      title: 'Cancel a queued change',
      description: 'Withdraw a queued change the app has not applied yet.',
      inputSchema: { changeId: z.string() },
      annotations: write,
    },
    async ({ changeId }) =>
      store.resolve(changeId, 'cancelled', 'cancelled from Claude') ? text({ cancelled: changeId }) : fail('Not pending (already applied, failed or unknown).'),
  );

  return server;
}
