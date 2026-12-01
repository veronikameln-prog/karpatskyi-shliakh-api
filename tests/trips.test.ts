import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, resetDb, testApp } from './helpers.js';
import { seed } from '../src/db/seed.js';

const app = testApp();
const trip = { region: 'chornohora', days: 2, people: 2, difficulty: 'medium', stay: 'hut', extras: ['transfer'] };
const contact = { name: "Олена Кравченко", email: 'olena@example.com', consent: true };

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());

describe('POST /api/trips/quote', () => {
  it('рахує похід, як конструктор на сайті, і підбирає маршрути', async () => {
    const res = await request(app).post('/api/trips/quote').send(trip);
    assert.equal(res.status, 200);
    // їжа 450×2×2=1800, колиба 400×1×2=800, трансфер 700×2=1400
    assert.equal(res.body.total, 4000);
    assert.equal(res.body.perPerson, 2000);
    assert.equal(res.body.nights, 1);
    assert.equal(res.body.lines.length, 3);
    assert.equal(res.body.relaxed, null);
    assert.ok(res.body.routes.length > 0 && res.body.routes.length <= 4);
    assert.ok(res.body.routes.every((r: { region: string; difficulty: string; days: number }) => r.region === 'chornohora' && r.difficulty === 'medium' && r.days <= 2));
    assert.ok(res.body.routes[0].coords, 'маршрути у форматі сайту');
  });

  it('приймає рядки з полів форми й повторні послуги', async () => {
    const res = await request(app).post('/api/trips/quote').send({ ...trip, days: ' 2 ', people: '2', extras: ['transfer', 'transfer'] });
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 4000);
    assert.deepEqual(res.body.values.extras, ['transfer']);
  });

  it('попередження приходять із сервера', async () => {
    const res = await request(app).post('/api/trips/quote').send({ ...trip, difficulty: 'hard', days: 1, people: 1 });
    const texts = res.body.notes.map((n: { text: string }) => n.text).join(' ');
    assert.match(texts, /2\+ дні/);
    assert.match(texts, /самому/);
  });

  it('послаблений підбір: на Боржаві немає складних', async () => {
    const res = await request(app).post('/api/trips/quote').send({ ...trip, region: 'borzhava', difficulty: 'hard', days: 7 });
    assert.equal(res.body.relaxed, 'difficulty');
  });

  it('помилки полів — тими самими словами, що на сайті', async () => {
    const res = await request(app).post('/api/trips/quote').send({ ...trip, days: '0', people: 'abc' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(res.body.error.fields.days, 'Похід триває щонайменше 1 день.');
    assert.equal(res.body.error.fields.people, 'Тут потрібне число, наприклад 2.');
  });

  for (const [field, value] of [['difficulty', 'extreme'], ['stay', 'castle'], ['extras', ['spa']], ['region', 'alps']] as const) {
    it(`неприпустиме ${field} = ${JSON.stringify(value)} — 400`, async () => {
      const res = await request(app).post('/api/trips/quote').send({ ...trip, [field]: value });
      assert.equal(res.status, 400);
      assert.ok(Object.keys(res.body.error.fields).some((key) => key.startsWith(field)), JSON.stringify(res.body.error));
    });
  }
});

describe('POST /api/trips/requests', () => {
  beforeEach(() => prisma.tripRequest.deleteMany());

  it('зберігає заявку із сумою, порахованою на сервері', async () => {
    const res = await request(app)
      .post('/api/trips/requests')
      .send({ ...trip, ...contact, phone: '+380 67 123 45 67', total: 1, perPerson: 1 });
    assert.equal(res.status, 201);
    assert.equal(res.body.total, 4000);
    const saved = await prisma.tripRequest.findUniqueOrThrow({ where: { id: res.body.id } });
    assert.equal(saved.total, 4000, 'сума з браузера ігнорується');
    assert.equal(saved.phone, '+380671234567');
    assert.equal(saved.status, 'NEW');
    assert.equal(saved.transfer, true);
    assert.equal(saved.regionId, 'chornohora');
  });

  it('телефон і коментар необов’язкові; «будь-який регіон» зберігається як null', async () => {
    const res = await request(app).post('/api/trips/requests').send({ ...trip, ...contact, region: 'any', phone: '' });
    assert.equal(res.status, 201);
    const saved = await prisma.tripRequest.findUniqueOrThrow({ where: { id: res.body.id } });
    assert.equal(saved.phone, null);
    assert.equal(saved.regionId, null);
  });

  it('без згоди й з неправильним email — 400 з поясненнями', async () => {
    const res = await request(app).post('/api/trips/requests').send({ ...trip, name: 'O', email: 'olena@', consent: false });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.fields.name, "Ім'я — щонайменше 2 літери.");
    assert.equal(res.body.error.fields.email, 'Перевір email: він має виглядати як name@example.com.');
    assert.equal(res.body.error.fields.consent, 'Потрібна згода на обробку повідомлення.');
    assert.equal(await prisma.tripRequest.count(), 0);
  });

  it('бот заповнив пастку — відповідь звичайна, але нічого не збережено', async () => {
    const res = await request(app).post('/api/trips/requests').send({ ...trip, ...contact, website: 'https://spam.example' });
    assert.equal(res.status, 201);
    assert.equal(res.body.id, null);
    assert.equal(await prisma.tripRequest.count(), 0);
  });

  describe('від користувача з акаунтом', () => {
    const secret = 's'.repeat(32);
    const accountsApp = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, registerLimit: 1000 });
    const signUp = async (email: string) => {
      const res = await request(accountsApp).post('/api/auth/register').send({ name: 'Олена Кравченко', email, password: 'karpaty2026' });
      return { id: res.body.user.id as number, auth: `Bearer ${res.body.token}` };
    };

    it('з токеном — заявка прив’язана до акаунта, а відповідь має повідомлення для людини', async () => {
      const olena = await signUp('olena-request@example.com');
      const res = await request(accountsApp).post('/api/trips/requests').set('Authorization', olena.auth).send({ ...trip, ...contact });
      assert.equal(res.status, 201);
      assert.match(res.body.message, /Заявку надіслано/);
      const saved = await prisma.tripRequest.findUniqueOrThrow({ where: { id: res.body.id } });
      assert.equal(saved.userId, olena.id);
    });

    it('без токена чи з недійсним токеном — звичайна заявка від гостя', async () => {
      const guest = await request(accountsApp).post('/api/trips/requests').send({ ...trip, ...contact });
      const forged = await request(accountsApp).post('/api/trips/requests').set('Authorization', 'Bearer broken.token').send({ ...trip, ...contact });
      assert.equal(guest.status, 201);
      assert.equal(forged.status, 201);
      const saved = await prisma.tripRequest.findMany({ where: { id: { in: [guest.body.id, forged.body.id] } } });
      assert.deepEqual(saved.map((r) => r.userId), [null, null]);
    });

    it('акаунт видалено, а токен живий — заявка все одно приймається, без автора', async () => {
      const temp = await signUp('temp-request@example.com');
      await prisma.user.delete({ where: { id: temp.id } });
      const res = await request(accountsApp).post('/api/trips/requests').set('Authorization', temp.auth).send({ ...trip, ...contact });
      assert.equal(res.status, 201);
      assert.equal((await prisma.tripRequest.findUniqueOrThrow({ where: { id: res.body.id } })).userId, null);
    });
  });
});

describe('POST /api/contact', () => {
  beforeEach(() => prisma.contactMessage.deleteMany());
  const message = { ...contact, phone: '+380 67 123 45 67', message: 'Підкажіть, чи можна з дитиною 8 років на Говерлу?' };

  it('зберігає повідомлення', async () => {
    const res = await request(app).post('/api/contact').send(message);
    assert.equal(res.status, 201);
    const saved = await prisma.contactMessage.findUniqueOrThrow({ where: { id: res.body.id } });
    assert.equal(saved.phone, '+380671234567');
    assert.equal(saved.status, 'NEW');
  });

  it('перевіряє поля тими самими RegEx, що й сайт', async () => {
    const res = await request(app).post('/api/contact').send({ name: '<script>', email: 'a@b', phone: '+38012', message: 'коротко', consent: true });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.error.fields, {
      name: 'Тільки літери, пробіл, апостроф або дефіс.',
      email: 'Перевір email: він має виглядати як name@example.com.',
      phone: 'Номер має бути у форматі +380 XX XXX XX XX.',
      message: 'Трохи детальніше — щонайменше 10 символів.'
    });
  });

  it('порожня форма — повідомлення під кожним полем', async () => {
    const res = await request(app).post('/api/contact').send({});
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.error.fields).sort(), ['consent', 'email', 'message', 'name', 'phone']);
  });

  it('ім’я з апострофом і дефісом проходить', async () => {
    const res = await request(app).post('/api/contact').send({ ...message, name: "Анна-Марія Ов'ян" });
    assert.equal(res.status, 201);
  });

  it('бот заповнив пастку — нічого не збережено', async () => {
    const res = await request(app).post('/api/contact').send({ ...message, website: 'x' });
    assert.equal(res.status, 201);
    assert.equal(await prisma.contactMessage.count(), 0);
  });
});

describe('захист від спаму', () => {
  it('після ліміту заявок — 429 TOO_MANY_REQUESTS', async () => {
    const limited = createApp({ prisma, corsOrigins: [], logging: false, writeLimit: 2 });
    const send = () => request(limited).post('/api/contact').send({});
    assert.equal((await send()).status, 400);
    assert.equal((await send()).status, 400);
    const blocked = await send();
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'TOO_MANY_REQUESTS');
  });
});
