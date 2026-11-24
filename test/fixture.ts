import type { Snapshot } from '../src/snapshot.js';

const oats = {
  code: 'oats-1',
  name: 'Rolled oats',
  brands: 'Acme',
  mealUnit: 'g',
  servingQuantity: 40,
  source: 'off',
  nutriments: { energyKcal100: 380, proteins100: 13, carbohydrates100: 60, fat100: 7, fiber100: 10, sodium100: 6, iron100: 4 },
};
const chicken = {
  code: 'c',
  name: 'Chicken breast',
  mealUnit: 'g',
  source: 'fdc',
  nutriments: { energyKcal100: 165, proteins100: 31, carbohydrates100: 0, fat100: 3.6 },
};

export function fixture(): Snapshot {
  return {
    schema: 1,
    generatedAt: '2026-11-24T20:00:00.000',
    app: { version: '2.7.0-willey' },
    profile: { heightCm: 180, weightKg: 82, gender: 'male', targetWeightKg: 78 },
    goals: {
      todayKcalGoal: 2400,
      waterGoalMl: 2500,
      nutrientReferences: { fiber: { amount: 38, unit: 'g', basis: 'AI' }, iron: { amount: 8, unit: 'mg', basis: 'RDA' } },
    },
    settings: { dayStartOffsetMinutes: 240 },
    intakes: [
      { id: 'i1', unit: 'g', amount: 80, type: 'breakfast', meal: oats, dateTime: '2026-11-23T07:30:00.000' },
      { id: 'i2', unit: 'g', amount: 200, type: 'dinner', meal: chicken, dateTime: '2026-11-23T19:00:00.000' },
      // 02:00 with a 04:00 boundary belongs to the 23rd
      { id: 'i3', unit: 'g', amount: 40, type: 'snack', meal: oats, dateTime: '2026-11-24T02:00:00.000' },
      // a midnight day label stays on its own day
      { id: 'i4', unit: 'g', amount: 100, type: 'lunch', meal: chicken, dateTime: '2026-11-24T00:00:00.000' },
    ],
    activities: [{ id: 'a1', duration: 45, burnedKcal: 300, date: '2026-11-23T17:00:00.000', physicalActivityDBO: { specificActivity: 'Weightlifting' } }],
    trackedDays: [
      { day: '2026-11-23T00:00:00.000', calorieGoal: 2400, caloriesTracked: 0 },
      { day: '2026-11-24T00:00:00.000', calorieGoal: 2700, caloriesTracked: 0 },
    ],
    weights: [
      { date: '2026-11-10T00:00:00.000', weightKg: 83 },
      { date: '2026-11-17T00:00:00.000', weightKg: 82.5 },
      { date: '2026-11-24T00:00:00.000', weightKg: 82 },
    ],
    water: [{ id: 'w1', dateTime: '2026-11-23T10:00:00.000', amountMl: 500 }],
    fasting: [{ id: 'f1', startedAt: '2026-11-22T20:00:00.000', targetDurationMinutes: 960, completedAt: '2026-11-23T12:30:00.000' }],
    recipes: [
      {
        id: 'r1',
        name: 'Overnight oats',
        ingredients: [{ snapshotMeal: oats as never, amount: 80, unit: 'g', convertedAmountG: 80 }],
        totalWeightG: 300,
        aggregatedNutrimentsPer100: { energyKcal100: 150, proteins100: 6 },
        servingsCount: 2,
      },
    ],
    customFoods: [],
    favourites: [],
  };
}
