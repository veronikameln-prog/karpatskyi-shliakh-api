import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { prisma, resetDb, testApp } from './helpers.js';
import { seed } from '../src/db/seed.js';

const app = testApp();
const trip = { region: 'chornohora', days: '2', people: 2, difficulty: 'medium', stay: 'hut', extras: ['transfer', 'transfer'], total: 1 };

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());

describe('плани за посиланням', () => {
  it('POST /api/plans зберігає план і дає коротке посилання', async () => {
    const res = await request(app).post('/api/plans').send(trip);
    assert.equal(res.status, 201);
    assert.match(res.body.id, /^[0-9A-Za-z]{8}$/);
    assert.equal(res.body.share, `/planner.html?plan=${res.body.id}`);
    assert.equal(res.headers.location, `/api/plans/${res.body.id}`);
    assert.equal(res.body.total, 4000, 'сума з браузера ігнорується');
    assert.deepEqual(res.body.input, { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: ['transfer'] });
  });

  it('GET /api/plans/:id повертає параметри й рахує перегляди', async () => {
    const { body: created } = await request(app).post('/api/plans').send(trip);
    const first = await request(app).get(`/api/plans/${created.id}`);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.input, created.input);
    assert.equal(first.body.views, 1);
    assert.equal((await request(app).get(`/api/plans/${created.id}`)).body.views, 2);
  });

  it('неіснуючий або кривий id — 404', async () => {
    assert.equal((await request(app).get('/api/plans/AAAAAAAA')).status, 404);
    assert.equal((await request(app).get('/api/plans/..%2Fetc')).status, 404);
  });

  it('неправильні параметри — 400 з поясненнями, нічого не збережено', async () => {
    const count = await prisma.plan.count();
    const res = await request(app).post('/api/plans').send({ ...trip, days: '0' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.fields.days, 'Похід триває щонайменше 1 день.');
    assert.equal((await request(app).post('/api/plans').send({ ...trip, region: 'alps' })).status, 400);
    assert.equal(await prisma.plan.count(), count);
  });
});

describe('POST /api/contact — відповідь для форми', () => {
  it('містить текст для користувача', async () => {
    const res = await request(app)
      .post('/api/contact')
      .send({ name: 'Олена', email: 'olena@example.com', phone: '+380671234567', message: 'Питання про маршрут', consent: true });
    assert.equal(res.status, 201);
    assert.match(res.body.message, /Відповімо/);
  });
});
