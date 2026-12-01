import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, resetDb } from './helpers.js';
import { seed } from '../src/db/seed.js';

const secret = 's'.repeat(32);
const app = createApp({ prisma, corsOrigins: [], logging: false, accounts: { secret }, admin: { password: 'admin-password-1', secret }, writeLimit: 1000 });

before(async () => {
  await resetDb();
  await seed(prisma);
});
after(() => prisma.$disconnect());

/** Підставляє в шаблон адреси справжні значення: маршрут, регіон, код плану чи числовий id */
function concrete(path: string) {
  if (path.startsWith('/api/regions/')) return path.replace('{id}', 'chornohora');
  if (path.startsWith('/api/routes/')) return path.replace('{id}', 'hoverla');
  if (path.startsWith('/api/plans/')) return path.replace('{id}', 'AAAAAAAA');
  return path.replace('{id}', '1');
}

describe('GET /api/openapi.json', () => {
  it('віддає документ OpenAPI 3.1 з версією з package.json', async () => {
    const res = await request(app).get('/api/openapi.json');
    assert.equal(res.status, 200);
    assert.equal(res.body.openapi, '3.1.0');
    assert.match(res.body.info.version, /^\d+\.\d+\.\d+$/);
    assert.ok(Object.keys(res.body.paths).length >= 30);
  });

  it('тіла запитів згенеровано зі схем перевірки (Zod)', async () => {
    const { body } = await request(app).get('/api/openapi.json');
    const review = body.paths['/api/routes/{id}/reviews'].post.requestBody.content['application/json'].schema;
    assert.deepEqual(review.required.sort(), ['name', 'rating', 'text']);
    assert.deepEqual(review.properties.rating, { type: 'integer', minimum: 1, maximum: 5 });
    const trip = body.paths['/api/trips/quote'].post.requestBody.content['application/json'].schema;
    assert.deepEqual(trip.properties.days, { type: 'integer', minimum: 1, maximum: 7 });
  });

  it('кожна описана адреса справді існує на сервері', async () => {
    const { body } = await request(app).get('/api/openapi.json');
    for (const [path, methods] of Object.entries(body.paths as Record<string, Record<string, unknown>>)) {
      for (const method of Object.keys(methods)) {
        const res = await (request(app) as unknown as Record<string, (url: string) => request.Test>)[method]!(concrete(path)).send({});
        assert.notEqual(res.body?.error?.message, 'Такої адреси в API немає.', `${method.toUpperCase()} ${path} описано, але сервер її не знає`);
      }
    }
  });
});
