/* Дії адміна з акаунтами: блокування, розблокування й видалення (PATCH / DELETE /api/admin/users/:id). */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed } from '../src/db/seed.js';
import { prisma, resetDb } from './helpers.js';

const secret = 'b'.repeat(32);
const adminPassword = 'admin-password-1';
const app = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, admin: { password: adminPassword, secret }, registerLimit: 1000, writeLimit: 1000 });
const password = 'karpaty2026';

let counter = 0;
async function signUp(name = 'Олена Кравченко') {
  counter += 1;
  const res = await request(app).post('/api/auth/register').send({ name, email: `blocked${counter}@example.com`, password });
  return { id: res.body.user.id as number, email: res.body.user.email as string, token: res.body.token as string };
}
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let adminToken = '';
let demoToken = '';
const block = (id: number | string, blocked: unknown, token = adminToken) => request(app).patch(`/api/admin/users/${id}`).set(bearer(token)).send({ blocked });

const review = { name: 'Олена', rating: 5, text: 'Чудовий маршрут, обов’язково повернуся ще раз.' };
const trip = { region: 'any', days: 1, people: 1, difficulty: 'easy', stay: 'tent', extras: [] };
const tripRequest = { ...trip, region: 'chornohora', name: 'Олена', email: 'olena@example.com', consent: true };

before(async () => {
  await resetDb();
  await seed(prisma);
  adminToken = (await request(app).post('/api/admin/login').send({ password: adminPassword })).body.token;
  demoToken = (await request(app).post('/api/admin/demo-login')).body.token;
});
beforeEach(() => prisma.user.deleteMany());
after(() => prisma.$disconnect());

describe('PATCH /api/admin/users/:id — блокування', () => {
  it('блокує: позначка в списку, фільтр ?blocked, повторне блокування не змінює дату', async () => {
    const olena = await signUp();
    const taras = await signUp('Тарас Гуцул');

    const res = await block(olena.id, true);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, olena.id);
    assert.equal(res.body.blocked, true);
    assert.ok(res.body.blockedAt);
    assert.equal(typeof res.body.trips, 'number');

    const again = await block(olena.id, true);
    assert.equal(again.body.blockedAt, res.body.blockedAt, 'дата першого блокування лишається');

    const list = await request(app).get('/api/admin/users').set(bearer(adminToken));
    const rows = new Map(list.body.items.map((u: { id: number; blocked: boolean }) => [u.id, u.blocked]));
    assert.deepEqual([rows.get(olena.id), rows.get(taras.id)], [true, false]);

    const onlyBlocked = await request(app).get('/api/admin/users?blocked=true').set(bearer(adminToken));
    assert.deepEqual(onlyBlocked.body.items.map((u: { id: number }) => u.id), [olena.id]);
    const onlyActive = await request(app).get('/api/admin/users?blocked=false').set(bearer(adminToken));
    assert.deepEqual(onlyActive.body.items.map((u: { id: number }) => u.id), [taras.id]);
    assert.equal((await request(app).get('/api/admin/users?blocked=maybe').set(bearer(adminToken))).status, 400);
  });

  it('заблокований не може увійти (403 ACCOUNT_BLOCKED), а з неправильним паролем — звичайна 401', async () => {
    const olena = await signUp();
    await block(olena.id, true);

    const res = await request(app).post('/api/auth/login').send({ email: olena.email, password });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ACCOUNT_BLOCKED');
    assert.equal(res.body.error.message, 'Акаунт заблоковано. Напиши нам, якщо це помилка.');
    assert.equal(res.body.token, undefined);

    const wrong = await request(app).post('/api/auth/login').send({ email: olena.email, password: 'wrong-pass1' });
    assert.equal(wrong.status, 401, 'без правильного пароля не видно, що акаунт заблоковано');
  });

  it('чинні токени заблокованого перестають діяти одразу; після розблокування знову діють', async () => {
    const olena = await signUp();
    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 200);

    await block(olena.id, true);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 401);
    assert.equal((await request(app).get('/api/me/trips').set(bearer(olena.token))).status, 401);
    assert.equal((await request(app).post('/api/me/trips').set(bearer(olena.token)).send(trip)).status, 401);

    const unblocked = await block(olena.id, false);
    assert.equal(unblocked.body.blocked, false);
    assert.equal(unblocked.body.blockedAt, null);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 200);
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password })).status, 200);
  });

  it('відгук і заявка з токеном заблокованого приймаються як від гостя', async () => {
    const olena = await signUp();
    await block(olena.id, true);

    const created = await request(app).post('/api/routes/hoverla/reviews').set(bearer(olena.token)).send(review);
    assert.equal(created.status, 202);
    assert.equal((await prisma.review.findUniqueOrThrow({ where: { id: created.body.id } })).userId, null);

    const requested = await request(app).post('/api/trips/requests').set(bearer(olena.token)).send(tripRequest);
    assert.equal(requested.status, 201);
    assert.equal((await prisma.tripRequest.findUniqueOrThrow({ where: { id: requested.body.id } })).userId, null);
  });

  it('погане тіло — 400; неіснуючий — 404; демо — 403; без токена — 401', async () => {
    const olena = await signUp();
    assert.equal((await block(olena.id, 'yes')).status, 400);
    assert.equal((await request(app).patch(`/api/admin/users/${olena.id}`).set(bearer(adminToken)).send({})).status, 400);
    assert.equal((await block('abc', true)).status, 400);

    const missing = await block(999999, true);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'NOT_FOUND');

    const demo = await block(olena.id, true, demoToken);
    assert.equal(demo.status, 403);
    assert.equal(demo.body.error.code, 'DEMO_READ_ONLY');
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: olena.id } })).blockedAt, null);

    assert.equal((await request(app).patch(`/api/admin/users/${olena.id}`).send({ blocked: true })).status, 401);
    assert.equal((await block(olena.id, true, olena.token)).status, 401, 'токен користувача адмінку не відкриває');
  });
});

describe('DELETE /api/admin/users/:id', () => {
  it('видаляє акаунт: походи зникають, відгуки й заявки лишаються без прив’язки, токен недійсний', async () => {
    const olena = await signUp();
    await request(app).post('/api/me/trips').set(bearer(olena.token)).send(trip);
    const reviewId = (await request(app).post('/api/routes/hoverla/reviews').set(bearer(olena.token)).send(review)).body.id as number;
    const requestId = (await request(app).post('/api/trips/requests').set(bearer(olena.token)).send(tripRequest)).body.id as number;
    assert.equal((await prisma.review.findUniqueOrThrow({ where: { id: reviewId } })).userId, olena.id);

    const res = await request(app).delete(`/api/admin/users/${olena.id}`).set(bearer(adminToken));
    assert.equal(res.status, 204);
    assert.equal(await prisma.user.count({ where: { id: olena.id } }), 0);
    assert.equal(await prisma.savedTrip.count({ where: { userId: olena.id } }), 0);
    assert.equal((await prisma.review.findUniqueOrThrow({ where: { id: reviewId } })).userId, null);
    assert.equal((await prisma.tripRequest.findUniqueOrThrow({ where: { id: requestId } })).userId, null);

    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 401);
    // Старий токен видаленого акаунта не ламає форму відгуку — просто як від гостя
    const late = await request(app).post('/api/routes/hoverla/reviews').set(bearer(olena.token)).send(review);
    assert.equal(late.status, 202);
    assert.equal((await prisma.review.findUniqueOrThrow({ where: { id: late.body.id } })).userId, null);

    assert.equal((await request(app).delete(`/api/admin/users/${olena.id}`).set(bearer(adminToken))).status, 404, 'вдруге — 404');
  });

  it('демо — 403 і акаунт лишається; неіснуючий — 404', async () => {
    const olena = await signUp();
    const demo = await request(app).delete(`/api/admin/users/${olena.id}`).set(bearer(demoToken));
    assert.equal(demo.status, 403);
    assert.equal(demo.body.error.code, 'DEMO_READ_ONLY');
    assert.equal(await prisma.user.count({ where: { id: olena.id } }), 1);
    assert.equal((await request(app).delete('/api/admin/users/999999').set(bearer(adminToken))).status, 404);
  });
});
