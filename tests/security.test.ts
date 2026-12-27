/* Захист: справжня IP за проксі, вхід в адмінку, журнал підозрілої активності, чужі дані, заголовки. */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAdminAuth } from '../src/auth/admin-auth.js';
import { seed } from '../src/db/seed.js';
import { securityLog } from '../src/middleware/security-log.js';
import { prisma, resetDb } from './helpers.js';

const secret = 'x'.repeat(32);
const admin = { password: 'test-password-123', secret };
const RENDER = '10.20.30.40';
const CLOUDFLARE = '172.70.1.2';

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());

describe('ліміти за проксі Render і Cloudflare', () => {
  const sent: string[] = [];
  const app = createApp({
    prisma,
    corsOrigins: [],
    logging: false,
    admin,
    loginLimit: 2,
    trustProxy: true,
    notifier: { notify: async (html) => void sent.push(html) }
  });
  const login = (forwarded: string, password = 'wrong') =>
    request(app).post('/api/admin/login').set('X-Forwarded-For', forwarded).send({ password });

  it('кожен відвідувач має свій ліміт, а підроблений заголовок його не обнуляє', async () => {
    const attacker = `203.0.113.5, ${CLOUDFLARE}, ${RENDER}`;
    assert.equal((await login(attacker)).status, 401);
    assert.equal((await login(attacker)).status, 401);
    assert.equal((await login(attacker)).status, 429);
    assert.equal((await login(`198.51.100.77, ${attacker}`)).status, 429, 'вигадана адреса на початку не допомагає');
    assert.equal((await login(`203.0.113.5, 162.158.9.9, 10.99.0.1`)).status, 429, 'інші проксі — той самий відвідувач');
    // Чужі спроби не закривають вхід власниці
    assert.equal((await login(`198.51.100.20, ${CLOUDFLARE}, ${RENDER}`, admin.password)).status, 200);
  });

  it('про підбір пароля приходить одне сповіщення з IP і без пароля', () => {
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /203\.0\.113\.5/);
    assert.doesNotMatch(sent[0]!, /wrong/);
  });
});

describe('токени адмінки', () => {
  const app = createApp({ prisma, corsOrigins: [], logging: false, admin, accounts: { secret } });

  it('після зміни пароля старий вхід не діє', () => {
    const { token } = createAdminAuth(admin).issueToken();
    assert.equal(createAdminAuth(admin).roleOf(token), 'admin');
    assert.equal(createAdminAuth({ ...admin, password: 'another-password-456' }).roleOf(token), null);
  });

  it('демо-роль не підвищити, змінивши payload', async () => {
    const [payload, signature] = createAdminAuth(admin).issueToken('demo').token.split('.');
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    const forged = `${Buffer.from(JSON.stringify({ ...claims, sub: 'admin' })).toString('base64url')}.${signature}`;
    assert.equal((await request(app).get('/api/admin/summary').set('Authorization', `Bearer ${forged}`)).status, 401);
  });

  it('усі адреси адмінки закриті без входу й для звичайного користувача', async () => {
    const user = await request(app).post('/api/auth/register').send({ name: 'Олена', email: 'olena@example.com', password: 'gory-2026' });
    assert.equal(user.status, 201);
    const calls = [
      ['get', 'summary'], ['get', 'reviews'], ['patch', 'reviews/1'], ['delete', 'reviews/1'], ['get', 'requests'], ['patch', 'requests/1'],
      ['get', 'users'], ['patch', 'users/1'], ['delete', 'users/1'], ['get', 'messages'], ['patch', 'messages/1']
    ] as const;
    for (const [method, path] of calls) {
      assert.equal((await request(app)[method](`/api/admin/${path}`)).status, 401, `${method} ${path}`);
      assert.equal((await request(app)[method](`/api/admin/${path}`).set('Authorization', `Bearer ${user.body.token}`)).status, 401, `${method} ${path}`);
    }
  });
});

describe('журнал підозрілої активності', () => {
  const lines: object[] = [];
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { log: object }).log = { warn: (line: object) => lines.push(line) };
    next();
  });
  app.use(securityLog);
  app.post('/api/auth/login', (_req, res) => void res.status(401).end());
  app.post('/api/me/password', (_req, res) => void res.status(400).end());
  app.post('/api/contact', (_req, res) => void res.status(400).end());
  app.get('/ok', (_req, res) => void res.end());

  it('пише невдалий вхід і неправильний пароль, але не звичайні запити', async () => {
    await request(app).post('/api/auth/login').send({ password: 'secret-value' });
    await request(app).post('/api/me/password');
    await request(app).post('/api/contact');
    await request(app).get('/ok');
    assert.deepEqual(lines.map((l) => (l as { path: string }).path), ['/api/auth/login', '/api/me/password']);
    assert.doesNotMatch(JSON.stringify(lines), /secret-value/);
  });
});

describe('відповіді API', () => {
  const app = createApp({ prisma, corsOrigins: ['https://site.example'], logging: false });

  it('зіпсована адреса — 400, а не 500', async () => {
    const res = await request(app).get('/api/routes/%E0');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_REQUEST');
  });

  it('чужий сайт не отримує дозволу CORS, заголовки захисту на місці', async () => {
    const res = await request(app).get('/api/routes').set('Origin', 'https://evil.example');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.match(res.headers['strict-transport-security']!, /max-age=31536000/);
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  it('спроба SQL-ін’єкції в пошуку — просто текст', async () => {
    const res = await request(app).get('/api/routes').query({ q: `'; DROP TABLE "Route"; --` });
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 0);
    assert.equal(await prisma.route.count(), 12);
  });
});
