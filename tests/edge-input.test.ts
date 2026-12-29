/* Зіпсоване чи навмисно дивне введення має давати 4xx або чесну відповідь, а не 500. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed } from '../src/db/seed.js';
import { prisma, resetDb } from './helpers.js';

const app = createApp({
  prisma,
  corsOrigins: [],
  logging: false,
  accounts: { secret: 's'.repeat(32) },
  admin: { password: 'edge-input-password', secret: 'a'.repeat(32) }
});
let user = '';
let admin = '';

before(async () => {
  await resetDb();
  await seed(prisma);
  user = `Bearer ${(await request(app).post('/api/auth/register').send({ name: 'Олена', email: 'olena@example.com', password: 'karpaty2026' })).body.token}`;
  admin = `Bearer ${(await request(app).post('/api/admin/login').send({ password: 'edge-input-password' })).body.token}`;
});
after(() => prisma.$disconnect());

describe('нульовий символ (Postgres не зберігає його в тексті)', () => {
  it('в адресі — 400', async () => {
    assert.equal((await request(app).get('/api/routes?q=%00abc')).status, 400);
    assert.equal((await request(app).get('/api/admin/users?q=%00').set('Authorization', admin)).status, 400);
  });

  it('у тексті форми — прибирається, повідомлення зберігається', async () => {
    const contact = { name: 'Олена', email: 'olena@example.com', phone: '+380671234567', message: 'Привіт\u0000 усім там', consent: true };
    assert.equal((await request(app).post('/api/contact').send(contact)).status, 201);
    assert.equal((await prisma.contactMessage.findFirstOrThrow()).message, 'Привіт усім там');
  });
});

describe('завеликий id чи номер сторінки', () => {
  it('id, більший за число в базі, — 404 або 400', async () => {
    for (const id of ['2147483648', '99999999999', '99999999999999999999999']) {
      const res = await request(app).delete(`/api/me/trips/${id}`).set('Authorization', user);
      assert.ok([400, 404].includes(res.status), `${id}: ${res.status}`);
    }
  });

  it('дуже далека сторінка не валить сервер', async () => {
    for (const page of ['99999999999', '9007199254740991']) {
      assert.ok((await request(app).get(`/api/routes/hoverla/reviews?page=${page}&limit=20`)).status < 500, page);
      assert.ok((await request(app).get(`/api/admin/users?page=${page}&pageSize=100`).set('Authorization', admin)).status < 500, page);
    }
  });
});

describe('пошук', () => {
  it('% і _ — звичайні символи, а не «будь-що»', async () => {
    for (const q of ['%25', '_', '%5C']) assert.equal((await request(app).get(`/api/routes?q=${q}`)).body.total, 0, q);
    assert.equal((await request(app).get('/api/admin/users?q=_').set('Authorization', admin)).body.total, 0);
    assert.equal((await request(app).get('/api/admin/users?q=olena').set('Authorization', admin)).body.total, 1);
  });
});
