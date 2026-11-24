import type { Nutriments100 } from './snapshot.js';

/** A food from a database, in the app's own nutrient units (per 100 g/ml). */
export interface FoodCandidate {
  /** "off:<barcode>" or "fdc:<fdcId>" — pass back to log_food / get_food. */
  ref: string;
  name: string;
  brands: string | null;
  source: 'off' | 'fdc';
  dataType: string | null;
  barcode: string | null;
  unit: 'g' | 'ml';
  servingQuantity: number | null;
  servingSize: string | null;
  nutrimentsPer100: Nutriments100;
}

export interface FoodSearchOptions {
  fdcApiKey?: string;
  fetchImpl?: typeof fetch;
  userAgent: string;
}

const OFF_FIELDS = 'code,product_name,product_name_en,brands,nutriments,serving_quantity,serving_size,quantity,product_quantity_unit';

// Open Food Facts stores every nutrient in grams per 100 g; the app keeps
// minerals and some vitamins in mg or µg, so scale on the way in.
const OFF_MAP: [keyof Nutriments100, string, number][] = [
  ['energyKcal100', 'energy-kcal_100g', 1],
  ['proteins100', 'proteins_100g', 1],
  ['carbohydrates100', 'carbohydrates_100g', 1],
  ['fat100', 'fat_100g', 1],
  ['sugars100', 'sugars_100g', 1],
  ['saturatedFat100', 'saturated-fat_100g', 1],
  ['fiber100', 'fiber_100g', 1],
  ['monounsaturatedFat100', 'monounsaturated-fat_100g', 1],
  ['polyunsaturatedFat100', 'polyunsaturated-fat_100g', 1],
  ['transFat100', 'trans-fat_100g', 1],
  ['cholesterol100', 'cholesterol_100g', 1000],
  ['sodium100', 'sodium_100g', 1000],
  ['potassium100', 'potassium_100g', 1000],
  ['magnesium100', 'magnesium_100g', 1000],
  ['calcium100', 'calcium_100g', 1000],
  ['iron100', 'iron_100g', 1000],
  ['zinc100', 'zinc_100g', 1000],
  ['phosphorus100', 'phosphorus_100g', 1000],
  ['vitaminA100', 'vitamin-a_100g', 1_000_000],
  ['vitaminC100', 'vitamin-c_100g', 1000],
  ['vitaminD100', 'vitamin-d_100g', 1_000_000],
  ['vitaminB6100', 'vitamin-b6_100g', 1000],
  ['vitaminB12100', 'vitamin-b12_100g', 1_000_000],
  ['niacin100', 'vitamin-pp_100g', 1000],
];

// FoodData Central nutrient numbers, already in the app's units.
const FDC_MAP: [keyof Nutriments100, string[]][] = [
  ['energyKcal100', ['208', '958', '957']],
  ['proteins100', ['203']],
  ['carbohydrates100', ['205']],
  ['fat100', ['204']],
  ['sugars100', ['269', '539']],
  ['saturatedFat100', ['606']],
  ['fiber100', ['291']],
  ['monounsaturatedFat100', ['645']],
  ['polyunsaturatedFat100', ['646']],
  ['transFat100', ['605']],
  ['cholesterol100', ['601']],
  ['sodium100', ['307']],
  ['potassium100', ['306']],
  ['magnesium100', ['304']],
  ['calcium100', ['301']],
  ['iron100', ['303']],
  ['zinc100', ['309']],
  ['phosphorus100', ['305']],
  ['vitaminA100', ['320']],
  ['vitaminC100', ['401']],
  ['vitaminD100', ['328']],
  ['vitaminB6100', ['415']],
  ['vitaminB12100', ['418']],
  ['niacin100', ['406']],
];

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** "Ferrero, Nutella" from either the v2 string or Search-a-licious's ["xx:Ferrero"]. */
function offBrands(raw: unknown): string | null {
  const list = Array.isArray(raw) ? raw.map((b) => String(b).replace(/^[a-z]{2}:/, '')) : typeof raw === 'string' ? [raw] : [];
  const joined = [...new Set(list.map((b) => b.trim()).filter(Boolean))].join(', ');
  return joined || null;
}

export function offProductToCandidate(p: Record<string, any>): FoodCandidate | null {
  const n = p.nutriments ?? {};
  const nutriments: Nutriments100 = {};
  for (const [key, field, factor] of OFF_MAP) {
    const v = num(n[field]);
    if (v !== null) nutriments[key] = v * factor;
  }
  if (nutriments.energyKcal100 == null) {
    const kj = num(n['energy-kj_100g']) ?? num(n['energy_100g']);
    if (kj !== null) nutriments.energyKcal100 = kj / 4.184;
  }
  if (nutriments.energyKcal100 == null) return null;
  const name = (p.product_name_en || p.product_name || '').trim();
  if (!name) return null;
  const unitHint = String(p.product_quantity_unit ?? p.quantity ?? '').toLowerCase();
  return {
    ref: `off:${p.code}`,
    name,
    brands: offBrands(p.brands),
    source: 'off',
    dataType: 'Open Food Facts',
    barcode: p.code ? String(p.code) : null,
    unit: /\bml\b|\bl\b|cl\b/.test(unitHint) ? 'ml' : 'g',
    servingQuantity: num(p.serving_quantity),
    servingSize: typeof p.serving_size === 'string' ? p.serving_size : null,
    nutrimentsPer100: nutriments,
  };
}

export function fdcFoodToCandidate(f: Record<string, any>): FoodCandidate | null {
  const byNumber = new Map<string, number>();
  for (const fn of f.foodNutrients ?? []) {
    const number = String(fn.nutrientNumber ?? fn.nutrient?.number ?? '');
    const value = num(fn.value ?? fn.amount);
    if (number && value !== null && !byNumber.has(number)) byNumber.set(number, value);
  }
  const nutriments: Nutriments100 = {};
  for (const [key, numbers] of FDC_MAP) {
    for (const number of numbers) {
      const v = byNumber.get(number);
      if (v !== undefined) {
        nutriments[key] = v;
        break;
      }
    }
  }
  if (nutriments.energyKcal100 == null) {
    const kj = byNumber.get('268');
    if (kj !== undefined) nutriments.energyKcal100 = kj / 4.184;
  }
  if (nutriments.energyKcal100 == null || !f.description) return null;
  const servingUnit = String(f.servingSizeUnit ?? '').toLowerCase();
  const serving = num(f.servingSize);
  return {
    ref: `fdc:${f.fdcId}`,
    name: String(f.description),
    brands: f.brandName || f.brandOwner || null,
    source: 'fdc',
    dataType: f.dataType ?? null,
    barcode: f.gtinUpc ?? null,
    unit: servingUnit === 'ml' ? 'ml' : 'g',
    servingQuantity: serving !== null && (servingUnit === 'g' || servingUnit === 'ml' || servingUnit === 'grm') ? serving : null,
    servingSize: f.householdServingFullText ?? (serving !== null ? `${serving} ${servingUnit}` : null),
    nutrimentsPer100: nutriments,
  };
}

/** Searches Open Food Facts and, when a key is configured, FoodData Central. */
export class FoodSearch {
  private readonly fetch: typeof fetch;
  private readonly cache = new Map<string, FoodCandidate>();

  constructor(private readonly opts: FoodSearchOptions) {
    this.fetch = opts.fetchImpl ?? fetch;
  }

  get hasFdc(): boolean {
    return Boolean(this.opts.fdcApiKey);
  }

  private remember(c: FoodCandidate | null): c is FoodCandidate {
    if (c) this.cache.set(c.ref, c);
    return c !== null;
  }

  private async json(url: string): Promise<any> {
    const res = await this.fetch(url, {
      headers: { 'User-Agent': this.opts.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return res.json();
  }

  /**
   * Search-a-licious for relevance order. It returns nutrients for only part
   * of its hits, so the rest are fetched in one batch from the v2 API by
   * barcode, keeping Search-a-licious's order.
   */
  async searchOff(query: string, limit: number): Promise<FoodCandidate[]> {
    const url = new URL('https://search.openfoodfacts.org/search');
    url.searchParams.set('q', query);
    url.searchParams.set('page_size', String(Math.min(limit * 2, 50)));
    url.searchParams.set('fields', OFF_FIELDS);
    const hits: Record<string, any>[] = (await this.json(url.href)).hits ?? [];
    const missing = hits.filter((h) => !h.nutriments && h.code).map((h) => String(h.code));
    const full = new Map<string, Record<string, any>>();
    if (missing.length) {
      const byCode = new URL('https://world.openfoodfacts.org/api/v2/search');
      byCode.searchParams.set('code', missing.join(','));
      byCode.searchParams.set('fields', OFF_FIELDS);
      byCode.searchParams.set('page_size', String(missing.length));
      try {
        for (const p of (await this.json(byCode.href)).products ?? []) full.set(String(p.code), p);
      } catch {
        // keep the hits that already carry nutrients
      }
    }
    return hits
      .map((h) => offProductToCandidate(h.nutriments ? h : { ...h, ...(full.get(String(h.code)) ?? {}) }))
      .filter((c): c is FoodCandidate => this.remember(c))
      .slice(0, limit);
  }

  async searchFdc(query: string, limit: number): Promise<FoodCandidate[]> {
    if (!this.opts.fdcApiKey) return [];
    const url = new URL('https://api.nal.usda.gov/fdc/v1/foods/search');
    url.searchParams.set('api_key', this.opts.fdcApiKey);
    url.searchParams.set('query', query);
    url.searchParams.set('pageSize', String(Math.min(limit, 50)));
    const body = await this.json(url.href);
    return (body.foods ?? [])
      .map(fdcFoodToCandidate)
      .filter((c: FoodCandidate | null) => this.remember(c))
      .slice(0, limit);
  }

  async search(query: string, source: 'all' | 'off' | 'fdc', limit: number) {
    const errors: string[] = [];
    const run = async (fn: () => Promise<FoodCandidate[]>, label: string) => {
      try {
        return await fn();
      } catch (e) {
        errors.push(`${label}: ${(e as Error).message}`);
        return [];
      }
    };
    const [off, fdc] = await Promise.all([
      source === 'fdc' ? [] : run(() => this.searchOff(query, limit), 'Open Food Facts'),
      source === 'off' ? [] : run(() => this.searchFdc(query, limit), 'FoodData Central'),
    ]);
    return { results: [...fdc, ...off], errors, fdcConfigured: this.hasFdc };
  }

  async byBarcode(barcode: string): Promise<FoodCandidate | null> {
    const clean = barcode.replace(/\D/g, '');
    const url = `https://world.openfoodfacts.org/api/v2/product/${clean}?fields=${OFF_FIELDS}`;
    try {
      const body = await this.json(url);
      const c = body.product ? offProductToCandidate({ code: clean, ...body.product }) : null;
      if (this.remember(c)) return c;
    } catch {
      // fall through to FDC's branded foods, which carry UPCs
    }
    if (!this.opts.fdcApiKey) return null;
    const hits = await this.searchFdc(clean, 5).catch(() => []);
    return hits.find((h) => h.barcode?.replace(/^0+/, '') === clean.replace(/^0+/, '')) ?? null;
  }

  /** A candidate by its ref: from this process's cache, else fetched. */
  async byRef(ref: string): Promise<FoodCandidate | null> {
    const cached = this.cache.get(ref);
    if (cached) return cached;
    const [kind, id] = ref.split(':');
    if (kind === 'off' && id) return this.byBarcode(id);
    if (kind === 'fdc' && id && this.opts.fdcApiKey) {
      const f = await this.json(`https://api.nal.usda.gov/fdc/v1/food/${id}?api_key=${this.opts.fdcApiKey}`);
      const c = fdcFoodToCandidate({ ...f, foodNutrients: (f.foodNutrients ?? []).map((n: any) => ({ nutrientNumber: n.nutrient?.number, value: n.amount })) });
      return this.remember(c) ? c : null;
    }
    return null;
  }
}
