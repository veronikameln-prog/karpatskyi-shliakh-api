import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { prisma, testApp } from './helpers.js';
import { loadConfig } from '../src/config.js';

after(() => prisma.$disconnect());

describe('GET /api/health', () => {
  it('сервер і база доступні', async () => {
    const res = await request(testApp()).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok', db: 'ok' });
  });
});

describe('помилки', () => {
  it('невідома адреса — 404 у єдиному форматі', async () => {
    const res = await request(testApp()).get('/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });

  it('невалідний JSON — 400 INVALID_JSON', async () => {
    const res = await request(testApp()).post('/api/health').set('Content-Type', 'application/json').send('{oops');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_JSON');
  });

  it('заголовки безпеки є, x-powered-by немає', async () => {
    const res = await request(testApp()).get('/api/health');
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  });

  it('CORS дозволяє сайт і не дозволяє чужий домен', async () => {
    const ok = await request(testApp()).get('/api/health').set('Origin', 'http://localhost:5173');
    assert.equal(ok.headers['access-control-allow-origin'], 'http://localhost:5173');
    const bad = await request(testApp()).get('/api/health').set('Origin', 'https://evil.example');
    assert.equal(bad.headers['access-control-allow-origin'], undefined);
  });
});

describe('налаштування', () => {
  it('без DATABASE_URL сервер не стартує й пояснює чому', () => {
    assert.throws(() => loadConfig({}), /DATABASE_URL/);
  });

  it('CORS_ORIGINS розбивається на список', () => {
    const config = loadConfig({ DATABASE_URL: 'postgresql://u:p@localhost:5434/db', CORS_ORIGINS: 'https://a.app, http://localhost:5173' });
    assert.deepEqual(config.CORS_ORIGINS, ['https://a.app', 'http://localhost:5173']);
    assert.equal(config.PORT, 3001);
  });
});
