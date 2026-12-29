import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed } from '../src/db/seed.js';
import { SAVED_TRIPS_LIMIT } from '../src/services/saved-trips.js';
import { prisma, resetDb } from './helpers.js';

const secret = 's'.repeat(32);
const app = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, registerLimit: 1000 });
const trip = { region: 'chornohora', days: '2', people: 2, difficulty: 'medium', stay: 'hut', extras: ['transfer', 'guide', 'guide'], total: 1 };

async function signUp(email: string) {
  const res = await request(app).post('/api/auth/register').send({ name: 'Олена Кравченко', email, password: 'karpaty2026' });
  return { id: res.body.user.id as number, auth: `Bearer ${res.body.token}` };
}

let olena: Awaited<ReturnType<typeof signUp>>;
let taras: Awaited<ReturnType<typeof signUp>>;

before(async () => {
  await resetDb();
  await seed(prisma);
  olena = await signUp('olena@example.com');
  taras = await signUp('taras@example.com');
});
after(() => prisma.$disconnect());
beforeEach(() => prisma.savedTrip.deleteMany());

describe('«Мої походи»: /api/me/trips', () => {
  it('без входу — 401', async () => {
    assert.equal((await request(app).get('/api/me/trips')).status, 401);
    assert.equal((await request(app).post('/api/me/trips').send(trip)).status, 401);
  });

  it('зберігає похід: суму рахує сервер, послуги без повторів, назва необов’язкова', async () => {
    const res = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, title: '  Говерла з друзями ' });
    assert.equal(res.status, 201);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.title, 'Говерла з друзями');
    assert.deepEqual(res.body.input, { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: ['guide', 'transfer'] });
    assert.ok(res.body.total > 1, 'сума з браузера ігнорується');
    assert.equal(res.body.perPerson, Math.round(res.body.total / 2));

    const any = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, region: 'any', extras: [] });
    assert.equal(any.body.title, null);
    assert.equal(any.body.input.region, 'any');
  });

  it('пам’ятає обраний маршрут, а невідомий пропускає', async () => {
    const known = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, route: 'pip-ivan' });
    assert.equal(known.body.input.route, 'pip-ivan');
    const gone = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, route: 'nema-takoho' });
    assert.equal(gone.status, 201);
    assert.equal(gone.body.input.route, undefined);
  });

  it('список — лише свої походи, найновіші першими', async () => {
    await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, title: 'перший' });
    await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, title: 'другий' });
    await request(app).post('/api/me/trips').set('Authorization', taras.auth).send({ ...trip, title: 'тарасів' });

    const res = await request(app).get('/api/me/trips').set('Authorization', olena.auth);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((t: { title: string }) => t.title), ['другий', 'перший']);
    assert.equal(res.body.limit, SAVED_TRIPS_LIMIT);
  });

  it('погані параметри чи невідомий регіон — 400 з поясненнями', async () => {
    const bad = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, days: 0, stay: 'castle' });
    assert.equal(bad.status, 400);
    assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['days', 'stay']);
    const region = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, region: 'mars' });
    assert.equal(region.status, 400);
    assert.equal(region.body.error.fields.region, 'Невідомий регіон');
    assert.equal(await prisma.savedTrip.count(), 0);
  });

  it('видалити можна лише свій похід; чужий поводиться як неіснуючий', async () => {
    const { body: saved } = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send(trip);
    const foreign = await request(app).delete(`/api/me/trips/${saved.id}`).set('Authorization', taras.auth);
    assert.equal(foreign.status, 404);
    assert.equal(await prisma.savedTrip.count(), 1);

    const own = await request(app).delete(`/api/me/trips/${saved.id}`).set('Authorization', olena.auth);
    assert.equal(own.status, 204);
    assert.equal((await request(app).delete(`/api/me/trips/${saved.id}`).set('Authorization', olena.auth)).status, 404);
    assert.equal((await request(app).delete('/api/me/trips/abc').set('Authorization', olena.auth)).status, 400);
  });

  it('перейменувати можна лише свій похід; порожня назва прибирає її', async () => {
    const { body: saved } = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send(trip);
    const rename = (id: number | string, title: unknown, auth = olena.auth) =>
      request(app).patch(`/api/me/trips/${id}`).set('Authorization', auth).send({ title });

    assert.equal((await request(app).patch(`/api/me/trips/${saved.id}`).send({ title: 'x' })).status, 401);

    const res = await rename(saved.id, '  Чорногора з друзями  ');
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.title, 'Чорногора з друзями');
    assert.equal(res.body.id, saved.id);
    assert.equal(res.body.total, saved.total);
    assert.deepEqual(res.body.input, saved.input);

    assert.equal((await rename(saved.id, '   ')).body.title, null);
    await rename(saved.id, 'знову');
    assert.equal((await rename(saved.id, null)).body.title, null);
    assert.equal((await prisma.savedTrip.findUniqueOrThrow({ where: { id: saved.id } })).title, null);

    const foreign = await rename(saved.id, 'тарасів', taras.auth);
    assert.equal(foreign.status, 404);
    assert.equal(foreign.body.error.message, 'Похід не знайдено.');
    assert.equal((await rename(saved.id + 1000, 'немає')).status, 404);
    assert.equal((await rename('abc', 'x')).status, 400);
    assert.equal((await prisma.savedTrip.findUniqueOrThrow({ where: { id: saved.id } })).title, null);
  });

  it('назва: до 80 символів, текстом і без керівних символів — інакше 400', async () => {
    const { body: saved } = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send(trip);
    const rename = (body: object) => request(app).patch(`/api/me/trips/${saved.id}`).set('Authorization', olena.auth).send(body);

    assert.equal((await rename({ title: 'я'.repeat(80) })).status, 200);
    const long = await rename({ title: 'я'.repeat(81) });
    assert.equal(long.status, 400);
    assert.equal(long.body.error.fields.title, 'Назва — не довше 80 символів.');
    for (const title of ['рядок\nдругий', 'таб\tтут', 'нуль\u0000']) {
      const bad = await rename({ title });
      assert.equal(bad.status, 400, JSON.stringify(title));
      assert.equal(bad.body.error.fields.title, 'Назва містить недопустимі символи.');
    }
    assert.equal((await rename({ title: 42 })).body.error.fields.title, 'Назва має бути текстом.');
    assert.equal((await rename({})).body.error.fields.title, 'Назва має бути текстом.');

    const post = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send({ ...trip, title: 'a\u0007b' });
    assert.equal(post.status, 400);
    assert.equal(post.body.error.fields.title, 'Назва містить недопустимі символи.');
  });

  it(`більше ${SAVED_TRIPS_LIMIT} походів — 409 TRIP_LIMIT`, async () => {
    await prisma.savedTrip.createMany({
      data: Array.from({ length: SAVED_TRIPS_LIMIT }, () => ({ userId: olena.id, days: 1, people: 1, difficulty: 'EASY' as const, stay: 'TENT' as const, total: 100 }))
    });
    const res = await request(app).post('/api/me/trips').set('Authorization', olena.auth).send(trip);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'TRIP_LIMIT');
  });

  it('акаунт видалено — збереження з живим токеном дає 401, а не 500', async () => {
    const temp = await signUp('temp@example.com');
    await prisma.user.delete({ where: { id: temp.id } });
    const res = await request(app).post('/api/me/trips').set('Authorization', temp.auth).send(trip);
    assert.equal(res.status, 401);
  });

  it('без секрету — 503 ACCOUNTS_DISABLED', async () => {
    const off = createApp({ prisma, corsOrigins: [], logging: false });
    assert.equal((await request(off).get('/api/me/trips')).body.error.code, 'ACCOUNTS_DISABLED');
  });
});
