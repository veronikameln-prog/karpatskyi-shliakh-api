import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { prisma, resetDb, testApp } from './helpers.js';
import { loadSeedData, seed, type SeedData } from '../src/db/seed.js';
import { estimatePerPerson, tripCost } from '../src/domain/pricing.js';
import { normalizeSearch } from '../src/domain/catalog.js';

const app = testApp();
let data: SeedData;

before(async () => {
  await resetDb();
  await seed(prisma);
  data = await loadSeedData();
});
after(() => prisma.$disconnect());

/* Еталон — логіка каталогу з сайту (src/js/routes.js), переписана один в один.
   API має знаходити ті самі маршрути в тому самому порядку. */
function siteFilter(f: { q?: string; region?: string; difficulty?: string; days?: string; budget?: number; sort?: string }) {
  const names = Object.fromEntries(data.regions.map((r) => [r.id, r.name]));
  const q = normalizeSearch(f.q ?? '');
  const sorters: Record<string, (a: SeedData['routes'][number], b: SeedData['routes'][number]) => number> = {
    popular: (a, b) => b.popularity - a.popularity,
    days: (a, b) => a.days - b.days || a.distanceKm - b.distanceKm,
    distance: (a, b) => a.distanceKm - b.distanceKm,
    peak: (a, b) => b.peakM - a.peakM
  };
  return data.routes
    .filter((r) =>
      (!q || normalizeSearch(`${r.name} ${names[r.region]} ${r.start}`).includes(q)) &&
      (!f.region || f.region === 'all' || r.region === f.region) &&
      (!f.difficulty || f.difficulty === 'all' || r.difficulty === f.difficulty) &&
      (f.days === '1' ? r.days === 1 : f.days === '2-3' ? r.days >= 2 && r.days <= 3 : true) &&
      (!f.budget || estimatePerPerson(r) <= f.budget))
    .sort((a, b) => sorters[f.sort ?? 'popular']!(a, b) || a.id.localeCompare(b.id))
    .map((r) => r.id);
}

describe('ціни — ті самі, що в конструкторі на сайті', () => {
  it('Говерла (1 день): їжа 2×450 + трансфер 2×700 = 2300, з особи 1150', () => {
    assert.deepEqual(tripCost({ days: 1, people: 2, stay: 'hut', extras: ['transfer'] }), { nights: 0, total: 2300, perPerson: 1150 });
    assert.equal(estimatePerPerson({ days: 1 }), 1150);
  });

  it('3 дні, колиба, гід і прокат на 4 людей', () => {
    // їжа 450·3·4=5400, колиба 400·2·4=3200, гід 2500·3=7500, прокат 250·3·4=3000
    assert.deepEqual(tripCost({ days: 3, people: 4, stay: 'hut', extras: ['guide', 'rent'] }), { nights: 2, total: 19100, perPerson: 4775 });
  });
});

describe('GET /api/routes', () => {
  it('за замовчуванням — 9 популярних маршрутів і дані для пагінації', async () => {
    const res = await request(app).get('/api/routes');
    assert.equal(res.status, 200);
    assert.equal(res.body.total, data.routes.length);
    assert.equal(res.body.items.length, 9);
    assert.equal(res.body.totalPages, 2);
    assert.equal(res.body.items[0].id, 'hoverla');
    assert.equal(res.body.items[0].regionName, 'Чорногора');
    assert.match(String(res.headers['cache-control']), /max-age=60/);
  });

  it('друга сторінка продовжує першу без повторів', async () => {
    const [p1, p2] = await Promise.all([request(app).get('/api/routes?page=1&limit=5'), request(app).get('/api/routes?page=2&limit=5')]);
    const ids = [...p1.body.items, ...p2.body.items].map((r: { id: string }) => r.id);
    assert.equal(new Set(ids).size, 10);
    assert.deepEqual(ids, siteFilter({}).slice(0, 10));
  });

  const cases = [
    { region: 'gorgany' },
    { difficulty: 'easy' },
    { days: '1' },
    { days: '2-3', sort: 'distance' },
    { difficulty: 'hard', sort: 'peak' },
    { budget: 3000 },
    { budget: 1200, sort: 'days' },
    { region: 'chornohora', difficulty: 'hard' },
    { q: 'хомяк' },
    { q: 'ГОРГАНИ' },
    { q: 'заросляк' },
    { q: 'такого немає' }
  ];
  for (const filters of cases) {
    it(`збігається з каталогом сайту: ${JSON.stringify(filters)}`, async () => {
      const res = await request(app).get('/api/routes').query({ ...filters, limit: 50 });
      assert.equal(res.status, 200);
      const expected = siteFilter(filters);
      assert.deepEqual(res.body.items.map((r: { id: string }) => r.id), expected);
      assert.equal(res.body.total, expected.length);
    });
  }

  it('порожній результат — 200, а не помилка', async () => {
    const res = await request(app).get('/api/routes?region=chornohora&difficulty=easy&days=1');
    assert.equal(res.status, 200);
    assert.equal(res.body.total, siteFilter({ region: 'chornohora', difficulty: 'easy', days: '1' }).length);
  });

  for (const [query, field] of [
    ['difficulty=extreme', 'difficulty'],
    ['days=5', 'days'],
    ['budget=-1', 'budget'],
    ['budget=abc', 'budget'],
    ['sort=price', 'sort'],
    ['page=0', 'page'],
    ['limit=500', 'limit'],
    ['region=../etc', 'region']
  ] as const) {
    it(`неправильний параметр ${query} — 400 з поясненням`, async () => {
      const res = await request(app).get(`/api/routes?${query}`);
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
      assert.ok(res.body.error.fields[field], JSON.stringify(res.body.error));
    });
  }
});

describe('GET /api/routes/:id', () => {
  it('маршрут у форматі сайту, регіон, відгуки й рейтинг', async () => {
    const res = await request(app).get('/api/routes/hoverla');
    assert.equal(res.status, 200);
    const source = data.routes.find((r) => r.id === 'hoverla')!;
    const { estimatePerPerson: estimate, ...route } = res.body.route;
    assert.deepEqual(route, source);
    assert.equal(estimate, 1150);
    assert.equal(res.body.region.id, 'chornohora');
    assert.equal(res.body.reviews.length, 1);
    assert.deepEqual(res.body.rating, { average: 5, count: 1 });
  });

  it('маршрут без відгуків — рейтинг null', async () => {
    const res = await request(app).get('/api/routes/pip-ivan');
    assert.deepEqual(res.body.rating, { average: null, count: 0 });
  });

  it('невідготований відгук не показується', async () => {
    const pending = await prisma.review.create({ data: { routeId: 'pip-ivan', authorName: 'Тест', rating: 1, text: 'Ще не перевірено' } });
    const res = await request(app).get('/api/routes/pip-ivan');
    assert.equal(res.body.reviews.length, 0);
    await prisma.review.delete({ where: { id: pending.id } });
  });

  it('неіснуючий маршрут — 404', async () => {
    const res = await request(app).get('/api/routes/everest');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });
});

describe('регіони, відгуки й весь каталог', () => {
  it('GET /api/regions — у порядку сайту з кількістю маршрутів', async () => {
    const res = await request(app).get('/api/regions');
    assert.deepEqual(res.body.map((r: { id: string }) => r.id), data.regions.map((r) => r.id));
    const total = res.body.reduce((sum: number, r: { routeCount: number }) => sum + r.routeCount, 0);
    assert.equal(total, data.routes.length);
  });

  it('GET /api/regions/:id — регіон і його маршрути', async () => {
    const res = await request(app).get('/api/regions/borzhava');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.region, data.regions.find((r) => r.id === 'borzhava'));
    assert.ok(res.body.routes.every((r: { region: string }) => r.region === 'borzhava'));
    assert.equal((await request(app).get('/api/regions/alps')).status, 404);
  });

  it('GET /api/reviews — лише опубліковані, з фільтром за маршрутом', async () => {
    const all = await request(app).get('/api/reviews');
    assert.equal(all.body.length, data.reviews.length);
    const hoverla = await request(app).get('/api/reviews?route=hoverla');
    assert.deepEqual(hoverla.body.map((r: { route: string }) => r.route), ['hoverla']);
  });

  it('GET /api/catalog — той самий вміст, що data.json сайту', async () => {
    const res = await request(app).get('/api/catalog');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.regions, data.regions);
    const byId = new Map(data.routes.map((r) => [r.id, r]));
    assert.equal(res.body.routes.length, data.routes.length);
    for (const { estimatePerPerson: _estimate, ...route } of res.body.routes) assert.deepEqual(route, byId.get(route.id as string));
    assert.deepEqual(
      res.body.reviews.map(({ name, route, rating, text }: Record<string, unknown>) => ({ name, route, rating, text })),
      data.reviews
    );
  });
});
