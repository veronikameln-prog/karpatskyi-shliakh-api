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
