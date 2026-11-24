import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Diary } from '../src/analytics.js';
import { diaryDay, weekday } from '../src/snapshot.js';
import { fixture } from './fixture.js';

test('diary days follow the app boundary rule', () => {
  assert.equal(diaryDay('2026-11-24T02:00:00.000', 240), '2026-11-23');
  assert.equal(diaryDay('2026-11-24T05:00:00.000', 240), '2026-11-24');
  assert.equal(diaryDay('2026-11-24T00:00:00.000', 240), '2026-11-24', 'midnight is a day label');
  assert.equal(diaryDay('2026-11-24T02:00:00.000', 0), '2026-11-24');
  assert.equal(weekday('2026-11-23'), 1);
  assert.equal(weekday('2026-11-29'), 7);
});

test('a day totals its entries and compares with its own goal', () => {
  const d = new Diary(fixture());
  const day = d.day('2026-11-23');
  // 80 g + 40 g oats (456 kcal) + 200 g chicken (330 kcal)
  assert.equal(day.totals.kcal, 786);
  assert.equal(day.goals?.kcal, 2400);
  assert.equal(day.remainingKcal, 2400 - 786);
  assert.equal(day.meals.find((m) => m.meal === 'snack')?.items.length, 1);
  assert.equal(day.activities[0].burnedKcal, 300);
  assert.equal(day.water.totalMl, 500);
  const fiber = day.nutrientsVsReference.find((n) => n.nutrient === 'fiber')!;
  assert.equal(fiber.amount, 12);
  assert.equal(fiber.percentOfReference, 32);
});

test('summary and periods average logged days only', () => {
  const d = new Diary(fixture());
  const s = d.summary('2026-11-20', '2026-11-24');
  assert.equal(s.daysLogged, 2);
  assert.equal(s.avgKcal, Math.round((786 + 165) / 2));
  assert.equal(s.weightChangeKg, null, 'one weigh-in in range');
  assert.equal(d.summary('2026-11-10', '2026-11-24').weightChangeKg, -1);
  const weeks = d.periods('2026-11-10', '2026-11-24', 'week');
  assert.deepEqual(weeks.map((w) => [w.start, w.end]), [
    ['2026-11-10', '2026-11-15'],
    ['2026-11-16', '2026-11-22'],
    ['2026-11-23', '2026-11-24'],
  ]);
});

test('weight trend fits a slope and projects the target', () => {
  const t = new Diary(fixture()).weightTrend('2026-11-01', '2026-11-30');
  assert.equal(t.trendKgPerWeek, -0.5);
  assert.ok(t.projectedTargetDate && t.projectedTargetDate > '2026-11-24');
});

test('top foods and entry search', () => {
  const d = new Diary(fixture());
  assert.equal(d.topFoods('2026-11-01', '2026-11-30', 'count', 5)[0].food, 'Rolled oats (Acme)');
  assert.equal(d.searchEntries({ query: 'chicken', limit: 10 }).length, 2);
  assert.equal(d.fasting(5)[0].actualHours, 16.5);
});
