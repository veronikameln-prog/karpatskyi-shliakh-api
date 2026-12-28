import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAdminAuth } from '../src/auth/admin-auth.js';
import { prisma, resetDb } from './helpers.js';
import { seed } from '../src/db/seed.js';
import { maskEmail, maskPhone } from '../src/services/demo-mask.js';

const admin = { password: 'test-password-123', secret: 'x'.repeat(32) };
const sent: string[] = [];
const notifier = { notify: async (html: string) => void sent.push(html) };
const app = createApp({ prisma, corsOrigins: [], logging: false, admin, notifier });

let token = '';
let demoToken = '';
const auth = () => ({ Authorization: `Bearer ${token}` });
const demo = () => ({ Authorization: `Bearer ${demoToken}` });

before(async () => {
  await resetDb();
  await seed(prisma);
  token = (await request(app).post('/api/admin/login').send({ password: admin.password })).body.token;
  demoToken = (await request(app).post('/api/admin/demo-login')).body.token;
});
after(() => prisma.$disconnect());

const review = { name: 'Тарас', rating: 4, text: 'Добрий маршрут, але на спуску слизько після дощу.' };
const trip = { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: ['transfer'] };
const contact = { name: 'Олена Кравченко', email: 'olena@example.com', consent: true };

describe('вхід в адмінку', () => {
  it('правильний пароль дає токен, неправильний — 401', async () => {
    assert.ok(token.includes('.'));
    const bad = await request(app).post('/api/admin/login').send({ password: 'wrong' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'UNAUTHORIZED');
  });

  it('без токена або з підробленим — 401', async () => {
    assert.equal((await request(app).get('/api/admin/reviews')).status, 401);
    const forged = createAdminAuth({ password: 'x', secret: 'y'.repeat(32) }).issueToken().token;
    assert.equal((await request(app).get('/api/admin/reviews').set('Authorization', `Bearer ${forged}`)).status, 401);
  });

  it('прострочений токен — 401', async () => {
    const old = createAdminAuth({ ...admin, now: () => new Date(Date.now() - 9 * 60 * 60 * 1000) }).issueToken().token;
    assert.equal((await request(app).get('/api/admin/summary').set('Authorization', `Bearer ${old}`)).status, 401);
  });

  it('після ліміту невдалих спроб — 429', async () => {
    const limited = createApp({ prisma, corsOrigins: [], logging: false, admin, loginLimit: 2 });
    const tryLogin = () => request(limited).post('/api/admin/login').send({ password: 'wrong' });
    await tryLogin();
    await tryLogin();
    assert.equal((await tryLogin()).status, 429);
  });

  it('без пароля на сервері адмінка вимкнена — 503', async () => {
    const off = createApp({ prisma, corsOrigins: [], logging: false });
    const res = await request(off).post('/api/admin/login').send({ password: 'x' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'ADMIN_DISABLED');
  });

  it('відповіді адмінки не кешуються', async () => {
    const res = await request(app).get('/api/admin/summary').set(auth());
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.role, 'admin');
  });
});

describe('модерація відгуків', () => {
  beforeEach(async () => {
    await prisma.review.deleteMany({ where: { status: { not: 'PUBLISHED' } } });
    sent.length = 0;
  });

  it('новий відгук: сповіщення, вкладка «на перевірці», після схвалення — на сайті', async () => {
    const created = await request(app).post('/api/routes/hoverla/reviews').send(review);
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /Новий відгук/);
    assert.match(sent[0]!, /Говерла/);

    const pending = await request(app).get('/api/admin/reviews?status=pending').set(auth());
    assert.equal(pending.status, 200);
    assert.deepEqual(pending.body.items.map((r: { id: number }) => r.id), [created.body.id]);
    assert.equal(pending.body.counts.pending, 1);
    assert.equal(pending.body.items[0].routeName, 'Говерла із Заросляка');

    const approved = await request(app).patch(`/api/admin/reviews/${created.body.id}`).set(auth()).send({ status: 'published' });
    assert.equal(approved.body.status, 'published');
    assert.ok(approved.body.publishedAt);

    const site = await request(app).get('/api/routes/hoverla/reviews');
    assert.equal(site.body.items[0].id, created.body.id, 'схвалений відгук — першим на сайті');
  });

  it('автор змінив відгук, поки його читали, — 409 і нічого не публікується; повторне схвалення не змінює дату', async () => {
    const { body } = await request(app).post('/api/routes/hoverla/reviews').send(review);
    const path = `/api/admin/reviews/${body.id}`;
    const seen = { rating: review.rating, text: review.text };
    const newText = 'Зовсім інший текст, якого модератор ще не бачив.';
    await prisma.review.update({ where: { id: body.id }, data: { text: newText } });

    const stale = await request(app).patch(path).set(auth()).send({ status: 'published', seen });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'REVIEW_CHANGED');
    assert.equal((await prisma.review.findUniqueOrThrow({ where: { id: body.id } })).status, 'PENDING');

    const first = await request(app).patch(path).set(auth()).send({ status: 'published', seen: { ...seen, text: newText } });
    assert.equal(first.status, 200);
    const again = await request(app).patch(path).set(auth()).send({ status: 'published' });
    assert.equal(again.body.publishedAt, first.body.publishedAt);
  });

  it('відхилений відгук на сайт не потрапляє; видалення — 204, повторне — 404', async () => {
    const { body } = await request(app).post('/api/routes/hoverla/reviews').send(review);
    await request(app).patch(`/api/admin/reviews/${body.id}`).set(auth()).send({ status: 'rejected' });
    const site = await request(app).get('/api/routes/hoverla/reviews');
    assert.ok(site.body.items.every((r: { id: number }) => r.id !== body.id));

    assert.equal((await request(app).delete(`/api/admin/reviews/${body.id}`).set(auth())).status, 204);
    assert.equal((await request(app).delete(`/api/admin/reviews/${body.id}`).set(auth())).status, 404);
  });

  it('неправильний статус чи id — 400, неіснуючий відгук — 404', async () => {
    assert.equal((await request(app).patch('/api/admin/reviews/1').set(auth()).send({ status: 'approved' })).status, 400);
    assert.equal((await request(app).patch('/api/admin/reviews/abc').set(auth()).send({ status: 'published' })).status, 400);
    assert.equal((await request(app).patch('/api/admin/reviews/99999').set(auth()).send({ status: 'published' })).status, 404);
  });

  it('бот у пастці — без сповіщення', async () => {
    await request(app).post('/api/routes/hoverla/reviews').send({ ...review, website: 'spam' });
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.length, 0);
  });
});

describe('заявки й повідомлення', () => {
  beforeEach(async () => {
    await prisma.tripRequest.deleteMany();
    await prisma.contactMessage.deleteMany();
    sent.length = 0;
  });

  it('заявка на похід: сповіщення з розрахунком, зміна статусу', async () => {
    const created = await request(app).post('/api/trips/requests').send({ ...trip, ...contact, comment: '<b>з дитиною</b>' });
    await new Promise((r) => setImmediate(r));
    assert.match(sent[0]!, /Заявка на похід/);
    assert.match(sent[0]!, /Чорногора/);
    assert.match(sent[0]!, /4 000 грн/);
    assert.match(sent[0]!, /&lt;b&gt;з дитиною/, 'HTML користувача екрановано');

    const list = await request(app).get('/api/admin/requests').set(auth());
    assert.equal(list.body.items[0].email, 'olena@example.com');
    assert.deepEqual(list.body.items[0].extras, ['transfer']);
    assert.equal(list.body.items[0].fromAccount, false);
    assert.doesNotMatch(sent[0]!, /з акаунта/);
    assert.equal(list.body.counts.new, 1);

    const done = await request(app).patch(`/api/admin/requests/${created.body.id}`).set(auth()).send({ status: 'done' });
    assert.equal(done.body.status, 'done');
    const filtered = await request(app).get('/api/admin/requests?status=new').set(auth());
    assert.equal(filtered.body.total, 0);
  });

  it('повідомлення з форми: сповіщення, список, статус', async () => {
    const created = await request(app)
      .post('/api/contact')
      .send({ ...contact, phone: '+380671234567', message: 'Чи можна з собакою на Пікуй?' });
    await new Promise((r) => setImmediate(r));
    assert.match(sent[0]!, /Повідомлення з сайту/);

    const summary = await request(app).get('/api/admin/summary').set(auth());
    assert.equal(summary.body.newMessages, 1);

    const res = await request(app).patch(`/api/admin/messages/${created.body.id}`).set(auth()).send({ status: 'in_progress' });
    assert.equal(res.body.status, 'in_progress');
  });
});

describe('демо-вхід', () => {
  it('бачить списки, але контакти й неопубліковані тексти приховано', async () => {
    await request(app).post('/api/contact').send({ ...contact, phone: '+380671234567', message: 'Секретне питання про маршрут' });
    await request(app).post('/api/routes/hoverla/reviews').send(review);

    const messages = await request(app).get('/api/admin/messages').set(demo());
    const m = messages.body.items[0];
    assert.equal(m.name, 'О•••');
    assert.equal(m.email, 'o•••@e•••.com');
    assert.equal(m.phone, '+380 •• ••• •• 67');
    assert.doesNotMatch(m.message, /Секретне/);

    const reviews = await request(app).get('/api/admin/reviews').set(demo());
    const pending = reviews.body.items.find((r: { status: string }) => r.status === 'pending');
    const published = reviews.body.items.find((r: { status: string }) => r.status === 'published');
    assert.equal(pending.name, 'Т•••');
    assert.doesNotMatch(pending.text, /слизько/);
    assert.notEqual(published.name.includes('•••'), true, 'опубліковані й так видно на сайті');
  });

  it('змінювати нічого не може — 403', async () => {
    const res = await request(app).patch('/api/admin/reviews/1').set(demo()).send({ status: 'rejected' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'DEMO_READ_ONLY');
    assert.equal((await request(app).delete('/api/admin/reviews/1').set(demo())).status, 403);
  });

  it('маски', () => {
    assert.equal(maskEmail('iryna@gmail.com'), 'i•••@g•••.com');
    assert.equal(maskPhone('+380501234567'), '+380 •• ••• •• 67');
    assert.equal(maskPhone(null), null);
  });
});

describe('CORS', () => {
  it('браузер може надіслати Authorization', async () => {
    const corsApp = createApp({ prisma, corsOrigins: ['http://localhost:5173'], logging: false, admin });
    const res = await request(corsApp)
      .options('/api/admin/reviews')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    assert.match(String(res.headers['access-control-allow-headers']), /Authorization/);
  });
});
