import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createUserAuth } from '../src/auth/user-auth.js';
import { createAdminAuth } from '../src/auth/admin-auth.js';
import { hashPassword, verifyPassword } from '../src/auth/passwords.js';
import { prisma, resetDb } from './helpers.js';

const secret = 's'.repeat(32);
// Ліміт реєстрацій піднято: тести створюють багато акаунтів з однієї адреси (сам ліміт перевіряє окремий тест)
const app = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, admin: { password: 'admin-password-1', secret }, registerLimit: 1000 });
const olena = { name: 'Олена Кравченко', email: 'Olena@Example.com', password: 'karpaty2026' };

before(() => resetDb());
after(() => prisma.$disconnect());

describe('паролі', () => {
  it('хеш не містить пароля, однакові паролі дають різні хеші, перевірка працює', async () => {
    const [a, b] = await Promise.all([hashPassword('karpaty2026'), hashPassword('karpaty2026')]);
    assert.notEqual(a, b, 'різна сіль');
    assert.ok(!a.includes('karpaty2026'));
    assert.match(a, /^scrypt\$32768\$8\$1\$/);
    assert.equal(await verifyPassword('karpaty2026', a), true);
    assert.equal(await verifyPassword('karpaty2027', a), false);
    assert.equal(await verifyPassword('karpaty2026', 'зіпсований'), false);
  });
});

describe('POST /api/auth/register', () => {
  beforeEach(() => prisma.user.deleteMany());

  it('створює акаунт і одразу входить; email без урахування регістру', async () => {
    const res = await request(app).post('/api/auth/register').send(olena);
    assert.equal(res.status, 201);
    assert.ok(res.body.token);
    assert.deepEqual(Object.keys(res.body.user).sort(), ['createdAt', 'email', 'id', 'name']);
    assert.equal(res.body.user.email, 'olena@example.com');
    assert.equal(res.headers['cache-control'], 'no-store');

    const saved = await prisma.user.findUniqueOrThrow({ where: { email: 'olena@example.com' } });
    assert.notEqual(saved.passwordHash, olena.password);
    assert.equal(saved.role, 'USER');
  });

  it('той самий email удруге — 409 з підказкою біля поля', async () => {
    await request(app).post('/api/auth/register').send(olena);
    const res = await request(app).post('/api/auth/register').send({ ...olena, email: 'OLENA@example.com' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EMAIL_TAKEN');
    assert.match(res.body.error.fields.email, /уже зареєстровано/);
  });

  it('слабкий, короткий чи порожній пароль і погані ім’я/email — 400 з поясненнями', async () => {
    const weak = await request(app).post('/api/auth/register').send({ ...olena, password: 'abcdefgh' });
    assert.equal(weak.body.error.fields.password, 'Додай у пароль хоча б одну літеру й одну цифру.');
    const short = await request(app).post('/api/auth/register').send({ ...olena, password: 'a1' });
    assert.equal(short.body.error.fields.password, 'Пароль — щонайменше 8 символів.');
    const empty = await request(app).post('/api/auth/register').send({});
    assert.deepEqual(Object.keys(empty.body.error.fields).sort(), ['email', 'name', 'password']);
    const bad = await request(app).post('/api/auth/register').send({ ...olena, name: '<b>', email: 'olena@' });
    assert.equal(bad.body.error.fields.name, 'Тільки літери, пробіл, апостроф або дефіс.');
    assert.equal(await prisma.user.count(), 0);
  });

  it('бот заповнив пастку — акаунт не створено', async () => {
    const res = await request(app).post('/api/auth/register').send({ ...olena, website: 'spam' });
    assert.equal(res.status, 400);
    assert.equal(await prisma.user.count(), 0);
  });

  it('після ліміту реєстрацій — 429', async () => {
    const limited = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, registerLimit: 1 });
    await request(limited).post('/api/auth/register').send(olena);
    const res = await request(limited).post('/api/auth/register').send({ ...olena, email: 'other@example.com' });
    assert.equal(res.status, 429);
  });
});

describe('POST /api/auth/login і GET /api/auth/me', () => {
  before(async () => {
    await prisma.user.deleteMany();
    await request(app).post('/api/auth/register').send(olena);
  });

  it('правильний пароль — токен; з ним /me повертає профіль', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'olena@example.com', password: olena.password });
    assert.equal(res.status, 200);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.user.name, olena.name);
    assert.equal(me.body.user.passwordHash, undefined);
  });

  it('неправильний пароль і неіснуючий email — однакова відповідь 401', async () => {
    const wrong = await request(app).post('/api/auth/login').send({ email: olena.email, password: 'karpaty2027' });
    const nobody = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'karpaty2026' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, nobody.body);
    assert.equal(wrong.body.error.message, 'Неправильний email або пароль.');
  });

  it('/me без токена, з підробленим, простроченим чи адмінським токеном — 401', async () => {
    assert.equal((await request(app).get('/api/auth/me')).status, 401);
    const forged = createUserAuth({ secret: 'x'.repeat(32) }).issueToken(1, 'hash').token;
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`)).status, 401);
    const expired = createUserAuth({ secret, now: () => new Date(Date.now() - 31 * 24 * 3600 * 1000) }).issueToken(1, 'hash').token;
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`)).status, 401);
    const adminToken = createAdminAuth({ password: 'admin-password-1', secret }).issueToken().token;
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`)).status, 401);
  });

  it('токен користувача не відкриває адмінку', async () => {
    const { body } = await request(app).post('/api/auth/login').send({ email: olena.email, password: olena.password });
    assert.equal((await request(app).get('/api/admin/summary').set('Authorization', `Bearer ${body.token}`)).status, 401);
  });

  it('акаунт видалено — старий токен більше не працює', async () => {
    const { body } = await request(app).post('/api/auth/register').send({ ...olena, email: 'temp@example.com' });
    await prisma.user.delete({ where: { id: body.user.id } });
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${body.token}`);
    assert.equal(me.status, 401);
  });
});

describe('без секрету акаунти вимкнені', () => {
  it('503 ACCOUNTS_DISABLED', async () => {
    const off = createApp({ prisma, corsOrigins: [], logging: false });
    const res = await request(off).post('/api/auth/login').send({ email: 'a@b.cd', password: 'x' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'ACCOUNTS_DISABLED');
  });
});
