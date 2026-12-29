import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
    assert.deepEqual([traverse.endLat, traverse.endLng, traverse.endName], [48.0994, 24.6863, 'Дземброня']);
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

  it('міграція координат виправляє стару точку, але не чіпає змінену вручну', async () => {
    const sql = await readFile(new URL('../prisma/migrations/20261226200000_fix_route_coords/migration.sql', import.meta.url), 'utf8');
    await prisma.route.update({ where: { id: 'borzhava-traverse' }, data: { peakLat: 48.6519, peakLng: 23.3081, peakName: 'Великий Верх' } });
    await prisma.route.update({ where: { id: 'khomiak' }, data: { peakLat: 48.4028, peakLng: 24.4617, endLat: 48.398, endLng: 24.497 } });
    await prisma.route.update({ where: { id: 'stii' }, data: { peakLat: 48.5, peakLng: 23.5 } });
    await prisma.$executeRawUnsafe(sql);

    const { routes } = await loadSeedData();
    for (const id of ['borzhava-traverse', 'khomiak']) {
      const row = await prisma.route.findUniqueOrThrow({ where: { id } });
      const { coords } = routes.find((r) => r.id === id)!;
      assert.deepEqual([row.peakLat, row.peakLng, row.peakName, row.endLat, row.endLng], [...coords.peak, coords.peakName, ...coords.end!]);
    }
    const stii = await prisma.route.findUniqueOrThrow({ where: { id: 'stii' } });
    assert.deepEqual([stii.peakLat, stii.peakLng], [48.5, 23.5]);
  });

  it('міграція повних відстаней доводить старий рядок до data.json, але не чіпає змінений вручну', async () => {
    const files = ['20261227090000_full_route_distances', '20261229002000_route_gain'];
    const sql = (await Promise.all(files.map((name) => readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8')))).join('\n');
    const { routes } = await loadSeedData();
    await prisma.route.update({ where: { id: 'chornohora-traverse' }, data: { distanceKm: 40, gainM: 2100, days: 3, endLat: 48.0469, endLng: 24.6278, endName: 'Піп Іван' } });
    await prisma.route.update({ where: { id: 'gereshaska' }, data: { distanceKm: 16, gainM: 900, days: 1, endLat: null, endLng: null, endName: null } });
    await prisma.route.update({
      where: { id: 'kamianka' },
      data: { distanceKm: 4, gainM: 150, description: "Коротка лісова прогулянка до каскадного водоспаду в Сколівських Бескидах. Підійде для першого знайомства з горами.", highlights: ['каскадний водоспад', 'тінистий ліс', 'до двох годин у дорозі'] }
    });
    await prisma.route.update({ where: { id: 'parashka' }, data: { distanceKm: 15, gainM: 700, days: 1 } });
    for (const statement of sql.split(/;\s*$/m).filter((part) => part.trim())) await prisma.$executeRawUnsafe(statement);

    for (const id of ['chornohora-traverse', 'gereshaska', 'kamianka']) {
      const row = await prisma.route.findUniqueOrThrow({ where: { id } });
      const route = routes.find((r) => r.id === id)!;
      assert.deepEqual(
        [row.distanceKm, row.gainM, row.days, row.description, row.highlights, row.endLat, row.endLng, row.endName],
        [route.distanceKm, route.gainM, route.days, route.description, route.highlights, route.coords.end?.[0] ?? null, route.coords.end?.[1] ?? null, route.coords.endName ?? null]
      );
    }
    assert.equal((await prisma.route.findUniqueOrThrow({ where: { id: 'parashka' } })).distanceKm, 15);
  });

  it('міграції описів і «Як дістатися» доводять старі рядки до data.json, але не чіпають змінений вручну', async () => {
    const { routes } = await loadSeedData();
    const fresh = (id: string) => routes.find((r) => r.id === id)!;
    await prisma.route.update({ where: { id: 'hoverla' }, data: { description: fresh('hoverla').description.replace('повз Малу Говерлу', 'хребтом Козьмещик') } });
    await prisma.route.update({ where: { id: 'borzhava-traverse' }, data: { access: [], description: fresh('borzhava-traverse').description.replace('Стій, Ґимба', 'Гимба, Стій') } });
    await prisma.route.updateMany({ where: { id: { in: ['syvulia', 'chornohora-traverse'] } }, data: { access: [] } });
    await prisma.route.update({ where: { id: 'synevyr' }, data: { access: ['Свій текст'] } });
    for (const name of ['20261229000000_hoverla_description', '20261229001000_route_access']) {
      const sql = await readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8');
      for (const statement of sql.split(/;\s*$/m).filter((part) => part.trim())) await prisma.$executeRawUnsafe(statement);
    }

    for (const id of ['hoverla', 'borzhava-traverse', 'syvulia', 'chornohora-traverse']) {
      const row = await prisma.route.findUniqueOrThrow({ where: { id } });
      assert.deepEqual([row.description, row.access], [fresh(id).description, fresh(id).access], id);
    }
    assert.deepEqual((await prisma.route.findUniqueOrThrow({ where: { id: 'synevyr' } })).access, ['Свій текст']);
  });

  it('міграція складності піднімає довгі маршрути до «Середній», але не чіпає змінений вручну', async () => {
    const sql = await readFile(new URL('../prisma/migrations/20261227120000_medium_long_routes/migration.sql', import.meta.url), 'utf8');
    await prisma.route.update({ where: { id: 'stii' }, data: { difficulty: 'EASY' } });
    await prisma.route.update({ where: { id: 'parashka' }, data: { difficulty: 'HARD' } });
    await prisma.$executeRawUnsafe(sql);

    assert.equal((await prisma.route.findUniqueOrThrow({ where: { id: 'stii' } })).difficulty, 'MEDIUM');
    assert.equal((await prisma.route.findUniqueOrThrow({ where: { id: 'parashka' } })).difficulty, 'HARD');
  });
});
