import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, resetDb, testApp } from './helpers.js';
import { seed } from '../src/db/seed.js';

const app = testApp();
const review = { name: 'Тарас Гуцул', rating: 5, text: 'Чудовий маршрут, на вершині був туман, але все одно варто.' };

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());

describe('GET /api/routes/:id/reviews', () => {
  beforeEach(() => prisma.review.deleteMany({ where: { routeId: 'pip-ivan' } }));

  it('сторінками, найновіші першими, з рейтингом за всіма опублікованими', async () => {
    const base = Date.UTC(2026, 4, 1);
    await prisma.review.createMany({
      data: Array.from({ length: 7 }, (_, i) => ({
        routeId: 'pip-ivan',
        authorName: `Автор ${i}`,
        rating: i % 2 ? 4 : 5,
        text: `Відгук номер ${i}`,
        status: 'PUBLISHED' as const,
        publishedAt: new Date(base + i * 86_400_000)
      }))
    });
    await prisma.review.create({ data: { routeId: 'pip-ivan', authorName: 'Чекає', rating: 1, text: 'Ще не перевірено' } });

    const p1 = await request(app).get('/api/routes/pip-ivan/reviews');
    assert.equal(p1.status, 200);
    assert.equal(p1.body.items.length, 5);
    assert.equal(p1.body.items[0].name, 'Автор 6');
    assert.equal(p1.body.total, 7);
    assert.equal(p1.body.hasNext, true);
    // 4 п'ятірки й 3 четвірки: 32 / 7 ≈ 4,57 → 4,6
    assert.deepEqual(p1.body.rating, { average: 4.6, count: 7 });

    const p2 = await request(app).get('/api/routes/pip-ivan/reviews?page=2');
    assert.deepEqual(p2.body.items.map((r: { name: string }) => r.name), ['Автор 1', 'Автор 0']);
    assert.equal(p2.body.hasNext, false);
  });

  it('без відгуків — порожньо й рейтинг null', async () => {
    const res = await request(app).get('/api/routes/pip-ivan/reviews');
    assert.deepEqual(res.body.items, []);
    assert.deepEqual(res.body.rating, { average: null, count: 0 });
  });

  it('неіснуючий маршрут — 404, завеликий ліміт — 400', async () => {
    assert.equal((await request(app).get('/api/routes/everest/reviews')).status, 404);
    assert.equal((await request(app).get('/api/routes/hoverla/reviews?limit=100')).status, 400);
  });
});

describe('POST /api/routes/:id/reviews', () => {
  beforeEach(() => prisma.review.deleteMany({ where: { status: 'PENDING' } }));

  it('приймає на модерацію і не показує до схвалення', async () => {
    const res = await request(app).post('/api/routes/hoverla/reviews').send({ ...review, text: `  ${review.text}\n\n\n\nP.S.  ` });
    assert.equal(res.status, 202);
    assert.equal(res.body.status, 'pending');
    assert.match(res.body.message, /після перевірки/);
    const saved = await prisma.review.findUniqueOrThrow({ where: { id: res.body.id } });
    assert.equal(saved.status, 'PENDING');
    assert.equal(saved.text, `${review.text}\n\nP.S.`, 'зайві порожні рядки й пробіли прибрано');

    const list = await request(app).get('/api/routes/hoverla/reviews');
    assert.ok(list.body.items.every((r: { id: number }) => r.id !== res.body.id));
  });

  it('помилки полів — тими самими словами, що у формі', async () => {
    const res = await request(app).post('/api/routes/hoverla/reviews').send({ name: 'Т', rating: 6, text: 'Коротко' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.error.fields, {
      name: "Ім'я — щонайменше 2 літери.",
      rating: 'Оцінка — ціле число від 1 до 5.',
      text: 'Розкажи трохи більше — щонайменше 20 символів.'
    });
    const long = await request(app).post('/api/routes/hoverla/reviews').send({ ...review, text: 'а'.repeat(801) });
    assert.equal(long.body.error.fields.text, 'Максимум 800 символів.');
    assert.equal((await request(app).post('/api/routes/hoverla/reviews').send({ ...review, rating: 4.5 })).status, 400);
  });

  it('відгук до неіснуючого маршруту — 404', async () => {
    assert.equal((await request(app).post('/api/routes/everest/reviews').send(review)).status, 404);
  });

  it('бот заповнив пастку — «успіх», але нічого не збережено', async () => {
    const res = await request(app).post('/api/routes/hoverla/reviews').send({ ...review, website: 'spam' });
    assert.equal(res.status, 202);
    assert.equal(res.body.id, null);
    assert.equal(await prisma.review.count({ where: { status: 'PENDING' } }), 0);
  });
});

describe('GET /api/reviews/featured', () => {
  it('лише опубліковані з оцінкою 4–5, не більше ліміту', async () => {
    const res = await request(app).get('/api/reviews/featured?limit=3');
    assert.equal(res.status, 200);
    assert.ok(res.body.length > 0 && res.body.length <= 3);
    assert.ok(res.body.every((r: { rating: number; route: string }) => r.rating >= 4 && r.route));
  });
});

describe('CORS', () => {
  it('браузер може надіслати Idempotency-Key', async () => {
    const res = await request(app)
      .options('/api/plans')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,idempotency-key');
    assert.match(String(res.headers['access-control-allow-headers']), /Idempotency-Key/i);
  });
});

describe('відгуки з акаунта', () => {
  const secret = 's'.repeat(32);
  const accountsApp = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, registerLimit: 1000 });
  const signUp = async (email: string) => {
    const res = await request(accountsApp).post('/api/auth/register').send({ name: 'Тарас Гуцул', email, password: 'karpaty2026' });
    return { id: res.body.user.id as number, auth: `Bearer ${res.body.token}` };
  };
  beforeEach(() => prisma.review.deleteMany({ where: { routeId: 'hoverla' } }));

  it('з токеном — відгук прив’язаний до акаунта; після публікації має позначку fromAccount', async () => {
    const taras = await signUp('taras-review@example.com');
    const res = await request(accountsApp).post('/api/routes/hoverla/reviews').set('Authorization', taras.auth).send(review);
    assert.equal(res.status, 202);
    const saved = await prisma.review.findUniqueOrThrow({ where: { id: res.body.id } });
    assert.equal(saved.userId, taras.id);

    await prisma.review.update({ where: { id: saved.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    await request(accountsApp).post('/api/routes/hoverla/reviews').send(review);
    await prisma.review.updateMany({ where: { routeId: 'hoverla', userId: null }, data: { status: 'PUBLISHED', publishedAt: new Date(Date.now() - 1000) } });
    const list = await request(accountsApp).get('/api/routes/hoverla/reviews');
    assert.deepEqual(list.body.items.map((r: { fromAccount: boolean }) => r.fromAccount), [true, false]);
  });

  it('«Мої відгуки»: лише свої, з назвою маршруту й статусом, зокрема ті, що чекають перевірки', async () => {
    const olha = await signUp('olha-review@example.com');
    const other = await signUp('other-review@example.com');
    await request(accountsApp).post('/api/routes/hoverla/reviews').set('Authorization', olha.auth).send(review);
    await request(accountsApp).post('/api/routes/hoverla/reviews').set('Authorization', other.auth).send(review);

    const mine = await request(accountsApp).get('/api/me/reviews').set('Authorization', olha.auth);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.items.length, 1);
    assert.equal(mine.body.items[0].status, 'pending');
    assert.equal(mine.body.items[0].routeName, 'Говерла із Заросляка');
    assert.equal((await request(accountsApp).get('/api/me/reviews')).status, 401);
  });

  it('недійсний токен чи видалений акаунт — відгук приймається як від гостя', async () => {
    const forged = await request(accountsApp).post('/api/routes/hoverla/reviews').set('Authorization', 'Bearer broken.token').send(review);
    const temp = await signUp('temp-review@example.com');
    await prisma.user.delete({ where: { id: temp.id } });
    const deleted = await request(accountsApp).post('/api/routes/hoverla/reviews').set('Authorization', temp.auth).send(review);
    assert.equal(forged.status, 202);
    assert.equal(deleted.status, 202);
    const saved = await prisma.review.findMany({ where: { id: { in: [forged.body.id, deleted.body.id] } } });
    assert.deepEqual(saved.map((r) => r.userId), [null, null]);
  });
});
