import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { prisma, resetDb } from './helpers.js';
import { loadSeedData, seed } from '../src/db/seed.js';

after(() => prisma.$disconnect());

describe('seed із data.json', () => {
  before(async () => {
    await resetDb();
    await seed(prisma);
  });

  it('переносить усі регіони, маршрути й відгуки', async () => {
    const data = await loadSeedData();
    assert.equal(await prisma.region.count(), data.regions.length);
    assert.equal(await prisma.route.count(), data.routes.length);
    assert.equal(await prisma.review.count({ where: { status: 'PUBLISHED' } }), data.reviews.length);
  });

  it('зберігає поля маршруту без втрат', async () => {
    const hoverla = await prisma.route.findUniqueOrThrow({ where: { id: 'hoverla' }, include: { region: true } });
    assert.equal(hoverla.region.name, 'Чорногора');
    assert.equal(hoverla.difficulty, 'MEDIUM');
    assert.equal(hoverla.peakM, 2061);
    assert.equal(hoverla.peakName, 'Говерла');
    assert.equal(hoverla.tips.length, 4);
    assert.ok(Array.isArray(hoverla.gallery) && hoverla.gallery.length === 4);
  });

  it('траверс зберігає кінцеву точку', async () => {
    const traverse = await prisma.route.findUniqueOrThrow({ where: { id: 'chornohora-traverse' } });
    assert.deepEqual([traverse.endLat, traverse.endLng, traverse.endName], [48.0469, 24.6278, 'Піп Іван']);
  });

  it('регіони зберігають порядок і сезон', async () => {
    const regions = await prisma.region.findMany({ orderBy: { sortOrder: 'asc' } });
    assert.equal(regions[0]?.id, 'chornohora');
    assert.equal(regions[0]?.monthFrom, 6);
    assert.equal(regions.find((r) => r.id === 'borzhava')?.longName, 'Полонинський хребет (Боржава)');
  });

  it('повторний запуск нічого не дублює й не перезаписує правки', async () => {
    await prisma.route.update({ where: { id: 'hoverla' }, data: { popularity: 1 } });
    await seed(prisma);
    const data = await loadSeedData();
    assert.equal(await prisma.route.count(), data.routes.length);
    assert.equal(await prisma.review.count(), data.reviews.length);
    assert.equal((await prisma.route.findUniqueOrThrow({ where: { id: 'hoverla' } })).popularity, 1);
  });
});
