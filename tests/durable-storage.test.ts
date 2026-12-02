/* Idempotency-Key і ліміти запитів у PostgreSQL (storage: 'database'): переживають «перезапуск»
   (новий екземпляр застосунку з тією самою базою), спільні між екземплярами, прибираються,
   а коли база недоступна — API працює далі без захисту (fail-open). */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';
import { idempotency } from '../src/middleware/idempotency.js';
import { postgresIdempotencyStore } from '../src/middleware/idempotency-store.js';
import { PostgresRateLimitStore } from '../src/middleware/rate-limit-store.js';
import { errorHandler } from '../src/middleware/errors.js';
import { prisma, resetDb } from './helpers.js';
import { seed } from '../src/db/seed.js';

const message = { name: 'Олена Кравченко', email: 'olena@example.com', phone: '+380 67 123 45 67', message: 'Підкажіть, чи можна з дитиною на Говерлу?', consent: true };
const plan = { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: [] };
const durableApp = (options: Partial<Parameters<typeof createApp>[0]> = {}) =>
  createApp({ prisma, corsOrigins: [], logging: false, writeLimit: 1000, storage: 'database', ...options });

// База, до якої неможливо під'єднатися: порт 1 на localhost закритий
const deadPrisma = new PrismaClient({ datasourceUrl: 'postgresql://nobody:nobody@127.0.0.1:1/none?connect_timeout=1' });

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(async () => {
  await deadPrisma.$disconnect();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await prisma.contactMessage.deleteMany();
  await prisma.idempotencyRecord.deleteMany();
  await prisma.rateLimitCounter.deleteMany();
});

describe('Idempotency-Key у базі', () => {
  it('повтор після «перезапуску» сервера повертає першу відповідь, а не створює дубль', async () => {
    const first = await request(durableApp()).post('/api/contact').set('Idempotency-Key', 'key-restart-001').send(message);
    const restarted = durableApp(); // новий екземпляр — пам'ять процесу порожня, база та сама
    const second = await request(restarted).post('/api/contact').set('Idempotency-Key', 'key-restart-001').send(message);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.headers['idempotent-replayed'], 'true');
    assert.deepEqual(second.body, first.body);
    assert.equal(await prisma.contactMessage.count(), 1);
  });

  it('повторює й заголовок Location (збережений план)', async () => {
    const first = await request(durableApp()).post('/api/plans').set('Idempotency-Key', 'key-location-01').send(plan);
    const second = await request(durableApp()).post('/api/plans').set('Idempotency-Key', 'key-location-01').send(plan);
    assert.equal(first.status, 201);
    assert.equal(second.headers.location, first.headers.location);
    assert.deepEqual(second.body, first.body);
  });

  it('той самий ключ з іншим тілом після перезапуску — 422', async () => {
    await request(durableApp()).post('/api/contact').set('Idempotency-Key', 'key-reused-db-1').send(message);
    const res = await request(durableApp()).post('/api/contact').set('Idempotency-Key', 'key-reused-db-1').send({ ...message, message: 'Зовсім інше повідомлення для перевірки.' });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
  });

  it('гонка: два одночасні запити на два екземпляри — один запис, однакові відповіді', async () => {
    const [a, b] = [durableApp(), durableApp()];
    const results = await Promise.all(
      [a, b, a, b].map((app) => request(app).post('/api/contact').set('Idempotency-Key', 'key-race-db-001').send(message))
    );
    for (const res of results) {
      assert.equal(res.status, 201);
      assert.deepEqual(res.body, results[0]!.body);
    }
    assert.equal(results.filter((res) => res.headers['idempotent-replayed'] === 'true').length, 3);
    assert.equal(await prisma.contactMessage.count(), 1);
  });

  // Мінізастосунок з керованим обробником: перевіряємо очікування, 409 і покинуті записи
  function slowApp(store = postgresIdempotencyStore(prisma), options: Parameters<typeof idempotency>[0] = {}) {
    let calls = 0;
    const app = express();
    app.use(express.json());
    app.use(idempotency({ store, waitMs: 300, pollMs: 20, ...options }));
    app.post('/slow', async (_req, res) => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, Number(_req.query.ms ?? 0)));
      res.status(201).json({ call: calls });
    });
    app.use(errorHandler);
    return { app, calls: () => calls };
  }

  it('повтор, поки перший запит ще виконується довше за waitMs, — 409 IDEMPOTENCY_REQUEST_IN_PROGRESS', async () => {
    const { app, calls } = slowApp();
    // .then() одразу відправляє запит; чекаємо, поки перший займе ключ у базі
    const firstPromise = request(app).post('/slow?ms=800').set('Idempotency-Key', 'key-in-progress').send({ a: 1 }).then((res) => res);
    while ((await prisma.idempotencyRecord.count()) === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await request(app).post('/slow?ms=800').set('Idempotency-Key', 'key-in-progress').send({ a: 1 });
    const first = await firstPromise;
    assert.equal(first.status, 201);
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'IDEMPOTENCY_REQUEST_IN_PROGRESS');
    assert.equal(calls(), 1);
  });

  it('запис «виконується», покинутий упалим сервером, через lockMs можна зайняти знову', async () => {
    const store = postgresIdempotencyStore(prisma);
    const { app, calls } = slowApp(store, { lockMs: 30_000 });
    // Імітуємо сервер, що зайняв ключ хвилину тому й упав, не дописавши відповідь
    const scopeRes = await request(app).post('/slow').set('Idempotency-Key', 'key-abandoned-1').send({ a: 1 });
    assert.equal(scopeRes.status, 201);
    await prisma.idempotencyRecord.updateMany({ data: { status: null, body: undefined, owner: 'crashed-server', lockedAt: new Date(Date.now() - 60_000) } });

    const retry = await request(app).post('/slow').set('Idempotency-Key', 'key-abandoned-1').send({ a: 1 });
    assert.equal(retry.status, 201);
    assert.equal(retry.headers['idempotent-replayed'], undefined);
    assert.equal(calls(), 2);
  });

  it('прострочені записи прибираються під час запитів (без окремого крона)', async () => {
    let time = new Date('2026-12-01T10:00:00Z').getTime();
    const app = durableApp({ now: () => new Date(time) });
    await request(app).post('/api/contact').set('Idempotency-Key', 'key-sweep-old-1').send(message);
    assert.equal(await prisma.idempotencyRecord.count(), 1);

    time += 25 * 60 * 60 * 1000; // минуло більше 24 годин
    await request(app).post('/api/contact').set('Idempotency-Key', 'key-sweep-new-1').send(message);
    await new Promise((resolve) => setTimeout(resolve, 100)); // прибирання не блокує запит
    const left = await prisma.idempotencyRecord.findMany();
    assert.equal(left.length, 1);
    assert.ok(left[0]!.expiresAt.getTime() > time);
  });

  it('база недоступна — запит усе одно виконується (без захисту від дублів)', async () => {
    const errors: unknown[] = [];
    const { app, calls } = slowApp(postgresIdempotencyStore(deadPrisma), { onStoreError: (error) => errors.push(error) });
    const res = await request(app).post('/slow').set('Idempotency-Key', 'key-db-down-001').send({ a: 1 });
    assert.equal(res.status, 201);
    assert.equal(calls(), 1);
    assert.ok(errors.length >= 1);
  });
});

describe('Ліміти запитів у базі', () => {
  it('ліміт спільний для двох екземплярів і переживає «перезапуск»', async () => {
    const [a, b] = [durableApp({ writeLimit: 3 }), durableApp({ writeLimit: 3 })];
    const send = (app: express.Express) => request(app).post('/api/contact').send(message);
    assert.equal((await send(a)).status, 201);
    assert.equal((await send(b)).status, 201);
    assert.equal((await send(a)).status, 201);
    const blocked = await send(b);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'TOO_MANY_REQUESTS');
    // Новий екземпляр (перезапуск) теж бачить вичерпаний ліміт
    assert.equal((await send(durableApp({ writeLimit: 3 }))).status, 429);
  });

  it('великі ліміти для тестів працюють і з базою', async () => {
    const app = durableApp({ writeLimit: 1000 });
    for (let i = 0; i < 15; i++) assert.equal((await request(app).post('/api/contact').send(message)).status, 201);
    const counter = await prisma.rateLimitCounter.findFirst({ where: { key: { startsWith: 'write:' } } });
    assert.equal(counter?.hits, 15);
  });

  it('skipSuccessfulRequests: успішні входи не рахуються (decrement), невдалі — рахуються', async () => {
    const admin = { password: 'correct-horse-battery', secret: 'durable-storage-test-secret-0123456789' };
    const app = durableApp({ admin, loginLimit: 2 });
    const login = (password: string) => request(durableApp({ admin, loginLimit: 2 })).post('/api/admin/login').send({ password });
    for (let i = 0; i < 5; i++) assert.equal((await request(app).post('/api/admin/login').send({ password: admin.password })).status, 200);
    assert.equal((await login('wrong')).status, 401);
    assert.equal((await login('wrong')).status, 401);
    assert.equal((await login('wrong')).status, 429);
    // Навіть правильний пароль чекає, поки вікно не мине — підбір не продовжити після перезапуску
    assert.equal((await login(admin.password)).status, 429);
  });

  it('вікно скидається: після resetAt лічильник починається з 1', async () => {
    let time = new Date('2026-12-01T10:00:00Z').getTime();
    const store = new PostgresRateLimitStore({ prisma, prefix: 'unit:', now: () => time });
    store.init({ windowMs: 60_000 } as Parameters<PostgresRateLimitStore['init']>[0]);
    assert.equal((await store.increment('1.2.3.4')).totalHits, 1);
    const second = await store.increment('1.2.3.4');
    assert.equal(second.totalHits, 2);
    assert.equal(second.resetTime?.getTime(), time + 60_000);
    await store.decrement('1.2.3.4');
    assert.equal((await store.get('1.2.3.4'))?.totalHits, 1);

    time += 61_000;
    assert.equal(await store.get('1.2.3.4'), undefined);
    const fresh = await store.increment('1.2.3.4');
    assert.equal(fresh.totalHits, 1);
    assert.equal(fresh.resetTime?.getTime(), time + 60_000);
    await store.resetKey('1.2.3.4');
    assert.equal(await store.get('1.2.3.4'), undefined);
  });

  it('база недоступна — ліміт пропускає запит (fail-open), а не валить API з 500', async () => {
    const admin = { password: 'correct-horse-battery', secret: 'durable-storage-test-secret-0123456789' };
    // Вхід в адмінку не ходить у базу, тож перевіряє саме поведінку лімітера
    const app = createApp({ prisma: deadPrisma, corsOrigins: [], logging: false, storage: 'database', admin, loginLimit: 1 });
    const originalError = console.error;
    console.error = () => {}; // express-rate-limit пише збій сховища в журнал — у тестах не шумимо
    try {
      for (let i = 0; i < 3; i++) assert.equal((await request(app).post('/api/admin/login').send({ password: 'wrong' })).status, 401);
    } finally {
      console.error = originalError;
    }
  });
});
