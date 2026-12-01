import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed } from '../src/db/seed.js';
import { prisma, resetDb } from './helpers.js';

const secret = 's'.repeat(32);
const adminPassword = 'admin-password-1';
const app = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, admin: { password: adminPassword, secret }, registerLimit: 1000, writeLimit: 1000 });
const password = 'karpaty2026';

let counter = 0;
async function signUp(name = 'Олена Кравченко') {
  counter += 1;
  const res = await request(app).post('/api/auth/register').send({ name, email: `user${counter}@example.com`, password });
  return { id: res.body.user.id as number, email: res.body.user.email as string, token: res.body.token as string };
}
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());

describe('PATCH /api/me/profile', () => {
  it('змінює ім’я; погане ім’я — 400 біля поля', async () => {
    const olena = await signUp();
    const res = await request(app).patch('/api/me/profile').set(bearer(olena.token)).send({ name: '  Олена Коваль ' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.name, 'Олена Коваль');
    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).body.user.name, 'Олена Коваль');

    const bad = await request(app).patch('/api/me/profile').set(bearer(olena.token)).send({ name: '<b>' });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.fields.name);
  });
});

describe('POST /api/me/password', () => {
  it('новий пароль: новий токен працює, старі токени (інші пристрої) — ні, вхід лише з новим паролем', async () => {
    const olena = await signUp();
    const otherDevice = (await request(app).post('/api/auth/login').send({ email: olena.email, password })).body.token as string;

    const res = await request(app).post('/api/me/password').set(bearer(olena.token)).send({ currentPassword: password, newPassword: 'hoverla2061' });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    assert.equal(res.headers['cache-control'], 'no-store');

    assert.equal((await request(app).get('/api/auth/me').set(bearer(res.body.token))).status, 200);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(otherDevice))).status, 401);
    assert.equal((await request(app).get('/api/me/trips').set(bearer(olena.token))).status, 401);

    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password })).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password: 'hoverla2061' })).status, 200);
  });

  it('неправильний поточний пароль — 400 біля поля, людина лишається в акаунті', async () => {
    const olena = await signUp();
    const res = await request(app).post('/api/me/password').set(bearer(olena.token)).send({ currentPassword: 'wrong-pass1', newPassword: 'hoverla2061' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'WRONG_PASSWORD');
    assert.equal(res.body.error.fields.currentPassword, 'Неправильний пароль.');
    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 200);
  });

  it('слабкий новий пароль — 400 з поясненням', async () => {
    const olena = await signUp();
    const res = await request(app).post('/api/me/password').set(bearer(olena.token)).send({ currentPassword: password, newPassword: 'abcdefgh' });
    assert.equal(res.body.error.fields.newPassword, 'Додай у пароль хоча б одну літеру й одну цифру.');
  });
});

describe('DELETE /api/me', () => {
  it('з паролем видаляє акаунт і походи; відгуки й заявки лишаються без прив’язки', async () => {
    const olena = await signUp();
    const trip = { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: [] };
    await request(app).post('/api/me/trips').set(bearer(olena.token)).send(trip);
    const review = await request(app).post('/api/routes/hoverla/reviews').set(bearer(olena.token)).send({ name: 'Олена', rating: 5, text: 'Чудовий маршрут, обов’язково повернуся ще раз.' });

    const wrong = await request(app).delete('/api/me').set(bearer(olena.token)).send({ password: 'wrong-pass1' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.fields.password, 'Неправильний пароль.');

    const res = await request(app).delete('/api/me').set(bearer(olena.token)).send({ password });
    assert.equal(res.status, 204);
    assert.equal(await prisma.user.count({ where: { id: olena.id } }), 0);
    assert.equal(await prisma.savedTrip.count({ where: { userId: olena.id } }), 0);
    assert.equal((await prisma.review.findUniqueOrThrow({ where: { id: review.body.id } })).userId, null);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password })).status, 401);
  });
});

describe('GET /api/admin/users', () => {
  const adminToken = async () => (await request(app).post('/api/admin/login').send({ password: adminPassword })).body.token as string;
  beforeEach(() => prisma.user.deleteMany());

  it('список акаунтів з лічильниками, без хешів паролів; пошук; у summary — кількість', async () => {
    const olena = await signUp('Олена Кравченко');
    await signUp('Тарас Гуцул');
    await request(app).post('/api/me/trips').set(bearer(olena.token)).send({ region: 'any', days: 1, people: 1, difficulty: 'easy', stay: 'tent', extras: [] });

    const token = await adminToken();
    const res = await request(app).get('/api/admin/users').set(bearer(token));
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 2);
    assert.equal(res.body.items[0].name, 'Тарас Гуцул', 'найновіші першими');
    const olenaRow = res.body.items.find((u: { id: number }) => u.id === olena.id);
    assert.deepEqual([olenaRow.trips, olenaRow.reviews, olenaRow.requests], [1, 0, 0]);
    assert.equal(JSON.stringify(res.body).includes('scrypt'), false, 'хешів паролів немає');

    const search = await request(app).get('/api/admin/users?q=олена').set(bearer(token));
    assert.equal(search.body.total, 1);
    assert.equal((await request(app).get('/api/admin/summary').set(bearer(token))).body.users, 2);
  });

  it('демо-вхід бачить знеособлені імена й email; токен користувача адмінку не відкриває', async () => {
    const olena = await signUp('Олена Кравченко');
    const demo = (await request(app).post('/api/admin/demo-login')).body.token as string;
    const res = await request(app).get('/api/admin/users').set(bearer(demo));
    assert.equal(res.body.items[0].name, 'О•••');
    assert.match(res.body.items[0].email, /^u•••@e•••\.com$/);
    assert.equal((await request(app).get('/api/admin/users').set(bearer(olena.token))).status, 401);
  });
});
