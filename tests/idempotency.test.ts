import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, resetDb } from './helpers.js';
import { seed } from '../src/db/seed.js';

const message = { name: 'Олена Кравченко', email: 'olena@example.com', phone: '+380 67 123 45 67', message: 'Підкажіть, чи можна з дитиною на Говерлу?', consent: true };

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());
beforeEach(async () => {
  await prisma.contactMessage.deleteMany();
  await prisma.idempotencyRecord.deleteMany();
});

// Однакова поведінка для обох сховищ: у пам'яті (тести) і в базі (сервер)
for (const storage of ['memory', 'database'] as const) {
  // Ліміт заявок піднято: тут багато запитів з однієї адреси
  const app = createApp({ prisma, corsOrigins: [], logging: false, writeLimit: 1000, storage });

  describe(`Idempotency-Key: захист від дублів (${storage})`, () => {
    it('повтор з тим самим ключем повертає першу відповідь і не створює другий запис', async () => {
      const first = await request(app).post('/api/contact').set('Idempotency-Key', 'key-repeat-0001').send(message);
      const second = await request(app).post('/api/contact').set('Idempotency-Key', 'key-repeat-0001').send(message);
      assert.equal(first.status, 201);
      assert.equal(second.status, 201);
      assert.deepEqual(second.body, first.body);
      assert.equal(first.headers['idempotent-replayed'], undefined);
      assert.equal(second.headers['idempotent-replayed'], 'true');
      assert.equal(await prisma.contactMessage.count(), 1);
    });

    it('два одночасні запити з одним ключем — один запис', async () => {
      const send = () => request(app).post('/api/contact').set('Idempotency-Key', 'key-parallel-01').send(message);
      const [a, b] = await Promise.all([send(), send()]);
      assert.deepEqual(a.body, b.body);
      assert.equal(await prisma.contactMessage.count(), 1);
    });

    it('без ключа чи з різними ключами — окремі записи', async () => {
      await request(app).post('/api/contact').send(message);
      await request(app).post('/api/contact').send(message);
      await request(app).post('/api/contact').set('Idempotency-Key', 'key-different-1').send(message);
      await request(app).post('/api/contact').set('Idempotency-Key', 'key-different-2').send(message);
      assert.equal(await prisma.contactMessage.count(), 4);
    });

    it('той самий ключ з іншим тілом — 422, нічого не записано', async () => {
      await request(app).post('/api/contact').set('Idempotency-Key', 'key-reused-0001').send(message);
      const res = await request(app).post('/api/contact').set('Idempotency-Key', 'key-reused-0001').send({ ...message, message: 'Зовсім інше повідомлення для перевірки.' });
      assert.equal(res.status, 422);
      assert.equal(res.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
      assert.equal(await prisma.contactMessage.count(), 1);
    });

    it('ключ діє лише для своєї адреси', async () => {
      const plan = { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: [] };
      const a = await request(app).post('/api/plans').set('Idempotency-Key', 'key-scoped-0001').send(plan);
      const b = await request(app).post('/api/contact').set('Idempotency-Key', 'key-scoped-0001').send(message);
      assert.equal(a.status, 201);
      assert.equal(b.status, 201);
      assert.equal(b.headers['idempotent-replayed'], undefined);
    });

    it('помилку не запам\'ятовує: повтор із тим самим ключем виконується наново', async () => {
      const bad = await request(app).post('/api/contact').set('Idempotency-Key', 'key-invalid-001').send({ ...message, email: 'olena@' });
      const again = await request(app).post('/api/contact').set('Idempotency-Key', 'key-invalid-001').send({ ...message, email: 'olena@' });
      assert.equal(bad.status, 400);
      assert.equal(again.status, 400);
      assert.equal(again.headers['idempotent-replayed'], undefined);
      const fixed = await request(app).post('/api/contact').set('Idempotency-Key', 'key-invalid-001').send(message);
      assert.equal(fixed.status, 201);
    });

    it('кривий ключ — 400', async () => {
      const res = await request(app).post('/api/contact').set('Idempotency-Key', 'short').send(message);
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_IDEMPOTENCY_KEY');
    });
  });
}
