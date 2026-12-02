import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { memoryMailer, resendMailer } from '../src/notify/mailer.js';
import { RESET_SENT } from '../src/auth-routes.js';
import { hashResetToken } from '../src/services/password-reset.js';
import { prisma, resetDb } from './helpers.js';

const secret = 's'.repeat(32);
const siteUrl = 'https://karpaty.example';
const mailer = memoryMailer();
const app = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, registerLimit: 1000, resetLimit: 1000, passwordReset: { mailer, siteUrl } });
const password = 'karpaty2026';

let counter = 0;
async function signUp() {
  counter += 1;
  const res = await request(app).post('/api/auth/register').send({ name: 'Олена Кравченко', email: `reset${counter}@example.com`, password });
  return { id: res.body.user.id as number, email: res.body.user.email as string, token: res.body.token as string };
}
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Просить лист і дістає токен з посилання в ньому */
async function requestReset(email: string) {
  const res = await request(app).post('/api/auth/password-reset').send({ email });
  assert.equal(res.status, 202);
  const letter = mailer.sent.at(-1)!;
  const token = /#reset=([\w-]+)/.exec(letter.text)?.[1];
  assert.ok(token, 'у листі є посилання з токеном');
  return { letter, token };
}

before(resetDb);
beforeEach(() => {
  mailer.sent.length = 0;
});
after(() => prisma.$disconnect());

describe('POST /api/auth/password-reset', () => {
  it('для неіснуючого email — та сама відповідь 202, лист не надсилається', async () => {
    const res = await request(app).post('/api/auth/password-reset').send({ email: 'nobody@example.com' });
    assert.equal(res.status, 202);
    assert.equal(res.body.message, RESET_SENT);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(mailer.sent.length, 0);
  });

  it('надсилає лист українською з посиланням; у базі лише хеш токена, строк — 1 година', async () => {
    const olena = await signUp();
    const res = await request(app).post('/api/auth/password-reset').send({ email: olena.email.toUpperCase() });
    assert.equal(res.status, 202);
    assert.equal(res.body.message, RESET_SENT, 'відповідь така сама, як для неіснуючого email');

    assert.equal(mailer.sent.length, 1);
    const [letter] = mailer.sent;
    assert.equal(letter!.to, olena.email);
    assert.match(letter!.subject, /Відновлення пароля/);
    assert.match(letter!.text, /Привіт, Олена Кравченко!/);
    const token = new RegExp(`${siteUrl}/account\\.html#reset=([\\w-]{43})`).exec(letter!.text)?.[1];
    assert.ok(token);
    assert.ok(letter!.html.includes(`#reset=${token}`));

    const rows = await prisma.passwordResetToken.findMany({ where: { userId: olena.id } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.tokenHash, hashResetToken(token!));
    assert.notEqual(rows[0]!.tokenHash, token);
    const ttl = rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime();
    assert.ok(Math.abs(ttl - 60 * 60 * 1000) < 5000, 'посилання діє годину');
  });

  it('неправильний email — 400 біля поля', async () => {
    const res = await request(app).post('/api/auth/password-reset').send({ email: 'not-an-email' });
    assert.equal(res.status, 400);
    assert.ok(res.body.error.fields.email);
  });

  it('ліміт: 5 запитів на годину з однієї адреси', async () => {
    const limited = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, passwordReset: { mailer, siteUrl } });
    for (let i = 0; i < 5; i += 1) assert.equal((await request(limited).post('/api/auth/password-reset').send({ email: 'nobody@example.com' })).status, 202);
    const res = await request(limited).post('/api/auth/password-reset').send({ email: 'nobody@example.com' });
    assert.equal(res.status, 429);
    assert.equal(res.body.error.code, 'TOO_MANY_REQUESTS');
  });
});

describe('POST /api/auth/password-reset/confirm', () => {
  it('новий пароль → сесія; старі токени входу недійсні; вхід лише з новим паролем', async () => {
    const olena = await signUp();
    const otherDevice = (await request(app).post('/api/auth/login').send({ email: olena.email, password })).body.token as string;
    const { token } = await requestReset(olena.email);

    const res = await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'hoverla2061' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.user.email, olena.email);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(res.body.token))).status, 200, 'новий токен працює');

    assert.equal((await request(app).get('/api/auth/me').set(bearer(olena.token))).status, 401);
    assert.equal((await request(app).get('/api/auth/me').set(bearer(otherDevice))).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password })).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password: 'hoverla2061' })).status, 200);
  });

  it('посилання одноразове: повтор — 400', async () => {
    const olena = await signUp();
    const { token } = await requestReset(olena.email);
    assert.equal((await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'hoverla2061' })).status, 200);
    const again = await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'petros2020' });
    assert.equal(again.status, 400);
    assert.equal(again.body.error.code, 'INVALID_RESET_TOKEN');
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password: 'hoverla2061' })).status, 200, 'пароль не змінився вдруге');
  });

  it('прострочене посилання — 400 з поясненням, пароль той самий', async () => {
    const olena = await signUp();
    const { token } = await requestReset(olena.email);
    await prisma.passwordResetToken.update({ where: { tokenHash: hashResetToken(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'hoverla2061' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RESET_TOKEN');
    assert.match(res.body.error.message, /недійсне або застаріло/);
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password })).status, 200);
  });

  it('новий лист робить попереднє посилання недійсним', async () => {
    const olena = await signUp();
    const first = await requestReset(olena.email);
    const second = await requestReset(olena.email);
    assert.equal((await request(app).post('/api/auth/password-reset/confirm').send({ token: first.token, newPassword: 'hoverla2061' })).status, 400);
    assert.equal((await request(app).post('/api/auth/password-reset/confirm').send({ token: second.token, newPassword: 'hoverla2061' })).status, 200);
  });

  it('заблокований акаунт: листа немає, а посилання, надіслане до блокування, — 403 без зміни пароля', async () => {
    const olena = await signUp();
    const { token } = await requestReset(olena.email);
    await prisma.user.update({ where: { id: olena.id }, data: { blockedAt: new Date() } });

    mailer.sent.length = 0;
    const again = await request(app).post('/api/auth/password-reset').send({ email: olena.email });
    assert.equal(again.status, 202);
    assert.equal(again.body.message, RESET_SENT, 'відповідь та сама');
    assert.equal(mailer.sent.length, 0);

    const res = await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'hoverla2061' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ACCOUNT_BLOCKED');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: olena.id } });
    await prisma.user.update({ where: { id: olena.id }, data: { blockedAt: null } });
    assert.equal((await request(app).post('/api/auth/login').send({ email: olena.email, password })).status, 200, 'пароль не змінився');
    assert.ok(user.blockedAt);
  });

  it('вигаданий токен — 400; слабкий пароль — 400 біля поля, посилання лишається дійсним', async () => {
    const fake = await request(app).post('/api/auth/password-reset/confirm').send({ token: 'x'.repeat(43), newPassword: 'hoverla2061' });
    assert.equal(fake.status, 400);
    assert.equal(fake.body.error.code, 'INVALID_RESET_TOKEN');

    const olena = await signUp();
    const { token } = await requestReset(olena.email);
    const weak = await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'abcdefgh' });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.error.fields.newPassword, 'Додай у пароль хоча б одну літеру й одну цифру.');
    assert.equal((await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'hoverla2061' })).status, 200);
  });
});

describe('без налаштованої пошти', () => {
  it('обидві адреси відповідають 503, решта акаунтів працює', async () => {
    const plain = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, registerLimit: 1000 });
    for (const path of ['/api/auth/password-reset', '/api/auth/password-reset/confirm']) {
      const res = await request(plain).post(path).send({ email: 'olena@example.com' });
      assert.equal(res.status, 503);
      assert.equal(res.body.error.code, 'PASSWORD_RESET_DISABLED');
    }
    assert.equal((await request(plain).post('/api/auth/login').send({ email: 'nobody@example.com', password })).status, 401);
  });
});

describe('resendMailer', () => {
  it('шле POST /emails з ключем у заголовку; помилка Resend — без ключа в тексті', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(status === 200 ? { id: 'abc' } : { message: 'Invalid `from` field' }), { status });
    }) as unknown as typeof fetch;
    const mail = resendMailer({ apiKey: 're_test_key_123456', from: 'Карпатський шлях <noreply@karpaty.example>', fetchImpl });

    await mail.send({ to: 'olena@example.com', subject: 'Тема', text: 'Текст', html: '<p>Текст</p>' });
    assert.equal(calls[0]!.url, 'https://api.resend.com/emails');
    assert.equal(calls[0]!.init.method, 'POST');
    assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, 'Bearer re_test_key_123456');
    assert.deepEqual(JSON.parse(calls[0]!.init.body as string), {
      from: 'Карпатський шлях <noreply@karpaty.example>',
      to: ['olena@example.com'],
      subject: 'Тема',
      text: 'Текст',
      html: '<p>Текст</p>'
    });

    status = 422;
    await assert.rejects(mail.send({ to: 'olena@example.com', subject: 'Т', text: 'Т', html: 'Т' }), (error: Error) => {
      assert.match(error.message, /Resend відповів 422: Invalid `from` field/);
      assert.doesNotMatch(error.message, /re_test_key/);
      return true;
    });
  });
});

describe('налаштування пошти (loadConfig)', () => {
  const base = { DATABASE_URL: 'postgresql://u:p@localhost:5434/db' };
  it('без змінних — вимкнено; усі три — увімкнено, / в кінці адреси сайту прибирається', async () => {
    const { loadConfig } = await import('../src/config.js');
    assert.equal(loadConfig(base).EMAIL_API_KEY, undefined);
    const config = loadConfig({ ...base, EMAIL_API_KEY: 're_abc123DEF456', EMAIL_FROM: 'Карпатський шлях <noreply@karpaty.example>', SITE_URL: 'https://karpaty.example/' });
    assert.equal(config.SITE_URL, 'https://karpaty.example');
  });
  it('лише частина змінних чи поганий ключ — зрозуміла помилка при старті', async () => {
    const { loadConfig } = await import('../src/config.js');
    assert.throws(() => loadConfig({ ...base, EMAIL_API_KEY: 're_abc123DEF456' }), /задаються разом/);
    assert.throws(() => loadConfig({ ...base, EMAIL_API_KEY: 'sk_123', EMAIL_FROM: 'a@b.cd', SITE_URL: 'https://a.b' }), /re_/);
  });
});
