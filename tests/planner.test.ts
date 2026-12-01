/* Модульні тести логіки конструктора — ті самі випадки, що в tests/planner-calc.test.js сайту:
   сервер має рахувати й попереджати точно так само, як браузер. */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateTrip, estimatePerPerson, matchRoutes, parseCount, type DifficultyKey } from '../src/domain/planner.js';
import { loadSeedData } from '../src/db/seed.js';

const base = { difficulty: 'easy' as DifficultyKey, stay: 'hut' as const, extras: [] as ('guide' | 'rent' | 'transfer')[] };

describe('parseCount: edge cases введення', () => {
  const error = (raw: unknown, field: 'days' | 'people') => parseCount(raw, field).error ?? '';

  it('порожньо, текст, дроби, нуль, мінус, межі', () => {
    assert.match(error('', 'days'), /Вкажи/);
    assert.match(error('   ', 'people'), /Вкажи/);
    assert.match(error(undefined, 'days'), /Вкажи/);
    assert.match(error('abc', 'days'), /число/);
    assert.match(error('2д', 'days'), /число/);
    assert.match(error('1e2', 'days'), /число/);
    assert.match(error('0x10', 'days'), /число/);
    assert.match(error('2.5', 'days'), /ціле/);
    assert.match(error('2,5', 'people'), /ціле/);
    assert.match(error('0', 'days'), /щонайменше 1/);
    assert.match(error('-3', 'people'), /щонайменше 1/);
    assert.match(error('8', 'days'), /експедиція/);
    assert.match(error('11', 'people'), /індивідуально/);
    assert.equal(parseCount(' 7 ', 'days').value, 7);
    assert.equal(parseCount('10', 'people').value, 10);
  });

  it('приймає й числа з JSON', () => {
    assert.equal(parseCount(3, 'days').value, 3);
    assert.match(error(2.5, 'days'), /ціле/);
    assert.match(error(true, 'days'), /число/);
    assert.match(error(null, 'days'), /Вкажи/);
  });
});

describe('calculateTrip', () => {
  it('2 дні, 2 людини, колиба, без опцій', () => {
    const r = calculateTrip({ ...base, days: 2, people: 2 });
    // харчування 450×2×2 = 1800, колиба 400×1×2 = 800
    assert.equal(r.total, 2600);
    assert.equal(r.perPerson, 1300);
    assert.equal(r.nights, 1);
  });

  it('усі опції: гід на групу, прокат і трансфер на кожного', () => {
    const r = calculateTrip({ ...base, days: 3, people: 4, stay: 'hotel', extras: ['guide', 'rent', 'transfer'] });
    // 450×3×4 + 1100×2×4 + 2500×3 + 250×3×4 + 700×4
    assert.equal(r.total, 5400 + 8800 + 7500 + 3000 + 2800);
    assert.equal(r.perPerson, Math.round(27500 / 4));
    assert.deepEqual(r.lines.map((l) => l.label), [
      'Харчування: 3 дн. × 4 ос.',
      'Готель: 2 ноч. × 4 ос.',
      'Гід: 3 дн. на групу',
      'Прокат спорядження: 3 дн. × 4 ос.',
      'Трансфер: 4 ос.'
    ]);
  });

  it('1 день — житло не рахується, є пояснення', () => {
    const r = calculateTrip({ ...base, days: 1, people: 3, stay: 'hotel' });
    assert.equal(r.total, 450 * 3);
    assert.ok(r.notes.some((n) => /ночівля не потрібна/.test(n.text)));
  });

  it('попередження про ризиковані комбінації', () => {
    const hardOneDay = calculateTrip({ ...base, difficulty: 'hard', days: 1, people: 2 });
    assert.ok(hardOneDay.notes.some((n) => n.type === 'warning' && /2\+ дні/.test(n.text)));

    const hardAlone = calculateTrip({ ...base, difficulty: 'hard', days: 2, people: 1 });
    assert.ok(hardAlone.notes.some((n) => /самому/.test(n.text)));

    const hotelRidge = calculateTrip({ ...base, difficulty: 'hard', days: 3, people: 2, stay: 'hotel' });
    assert.ok(hotelRidge.notes.some((n) => /далеко від готелів/.test(n.text)));

    const guideAlone = calculateTrip({ ...base, days: 2, people: 1, extras: ['guide'] });
    const tip = guideAlone.notes.find((n) => n.type === 'tip' && /4 людей/.test(n.text));
    assert.ok(tip);
    assert.match(tip.text, /1\s250 грн/); // 2500×2/4, формат uk-UA з нерозривним пробілом

    const tent = calculateTrip({ ...base, days: 2, people: 2, stay: 'tent' });
    assert.ok(tent.notes.some((n) => /Прокат спорядження/.test(n.text)));
  });
});

describe('matchRoutes', async () => {
  const { routes } = await loadSeedData();
  const rs = routes.map((r) => ({ ...r, region: r.region }));

  it('точний збіг і тривалість не довша за похід', () => {
    const r = matchRoutes(rs, { region: 'gorgany', difficulty: 'easy', days: 1 });
    assert.equal(r.relaxed, null);
    assert.ok(r.routes.length > 0);
    assert.ok(r.routes.every((x) => x.region === 'gorgany' && x.difficulty === 'easy' && x.days <= 1));
  });

  it('якщо збігу немає — послаблює фільтр', () => {
    const r = matchRoutes(rs, { region: 'borzhava', difficulty: 'hard', days: 7 });
    assert.equal(r.relaxed, 'difficulty');
    assert.ok(r.routes.every((x) => x.region === 'borzhava'));
    assert.notEqual(matchRoutes(rs, { region: 'any', difficulty: 'hard', days: 1 }).relaxed, null);
  });
});

describe('estimatePerPerson', () => {
  it('1 день — 1150, 3 дні — 2850, довший не дешевший', () => {
    assert.equal(estimatePerPerson({ days: 1 }), 1150);
    assert.equal(estimatePerPerson({ days: 3 }), 2850);
    assert.ok(estimatePerPerson({ days: 2 }) > estimatePerPerson({ days: 1 }));
  });
});
