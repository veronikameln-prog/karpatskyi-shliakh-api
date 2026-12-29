/* Початкові дані: 5 регіонів, 12 маршрутів і 6 відгуків — ті самі, що були в data/data.json сайту
   (копія лежить у prisma/data/data.json).
   Запуск: npm run db:seed (розробка) або node dist/db/seed.js (сервер, під час старту).
   Повторний запуск безпечний: створює лише те, чого ще немає, і не перезаписує зміни, зроблені в базі. */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Difficulty, PrismaClient, ReviewStatus } from '@prisma/client';
import { routeDerivedFields } from '../domain/catalog.js';

type LatLng = [number, number];

interface RegionJson {
  id: string;
  name: string;
  longName?: string;
  tagline: string;
  short: string;
  peak: string;
  peakShort: string;
  difficulty: string;
  season: string;
  start: string;
  image: string;
  months: [number, number];
  access: string[];
  center: LatLng;
  outline: LatLng[];
}

interface RouteJson {
  id: string;
  name: string;
  region: string;
  difficulty: 'easy' | 'medium' | 'hard';
  days: number;
  distanceKm: number;
  gainM: number;
  peakM: number;
  start: string;
  popularity: number;
  description: string;
  highlights: string[];
  image: string;
  subtitle?: string;
  hero?: string;
  access?: string[];
  tips?: string[];
  gallery?: { src: string; caption: string }[];
  coords: { start: LatLng; peak: LatLng; peakName?: string; end?: LatLng; endName?: string };
}

interface ReviewJson {
  name: string;
  route: string;
  rating: number;
  text: string;
}

export interface SeedData {
  regions: RegionJson[];
  routes: RouteJson[];
  reviews: ReviewJson[];
}

const DIFFICULTY: Record<RouteJson['difficulty'], Difficulty> = {
  easy: Difficulty.EASY,
  medium: Difficulty.MEDIUM,
  hard: Difficulty.HARD
};

// Однаковий шлях і з src/db/seed.ts, і з dist/db/seed.js
const DATA_URL = new URL('../../prisma/data/data.json', import.meta.url);

export async function loadSeedData(): Promise<SeedData> {
  return JSON.parse(await readFile(DATA_URL, 'utf8')) as SeedData;
}

export async function seed(client: PrismaClient, data?: SeedData) {
  const { regions, routes, reviews } = data ?? (await loadSeedData());
  const emptyDb = (await client.region.count()) === 0;

  for (const [index, r] of regions.entries()) {
    const region = {
      id: r.id,
      name: r.name,
      longName: r.longName ?? null,
      tagline: r.tagline,
      short: r.short,
      peak: r.peak,
      peakShort: r.peakShort,
      difficultyLabel: r.difficulty,
      season: r.season,
      start: r.start,
      image: r.image,
      monthFrom: r.months[0],
      monthTo: r.months[1],
      access: r.access,
      centerLat: r.center[0],
      centerLng: r.center[1],
      outline: r.outline,
      sortOrder: index
    };
    // update: {} — лише створює відсутнє, тож правки в базі (згодом — з адмінки) не перезаписуються
    await client.region.upsert({ where: { id: region.id }, update: {}, create: region });
  }

  const regionNames = new Map(regions.map((r) => [r.id, r.name]));
  for (const r of routes) {
    const derived = routeDerivedFields(r, regionNames.get(r.region) ?? '');
    const route = {
      id: r.id,
      name: r.name,
      regionId: r.region,
      difficulty: DIFFICULTY[r.difficulty],
      days: r.days,
      distanceKm: r.distanceKm,
      gainM: r.gainM,
      peakM: r.peakM,
      start: r.start,
      popularity: r.popularity,
      description: r.description,
      highlights: r.highlights,
      image: r.image,
      subtitle: r.subtitle ?? null,
      hero: r.hero ?? null,
      access: r.access ?? [],
      tips: r.tips ?? [],
      ...(r.gallery && { gallery: r.gallery }),
      startLat: r.coords.start[0],
      startLng: r.coords.start[1],
      peakLat: r.coords.peak[0],
      peakLng: r.coords.peak[1],
      peakName: r.coords.peakName ?? null,
      endLat: r.coords.end?.[0] ?? null,
      endLng: r.coords.end?.[1] ?? null,
      endName: r.coords.endName ?? null,
      ...derived
    };
    // Похідні поля оновлюються завжди (вони рахуються з коду, а не редагуються вручну), решта — лише створюється
    await client.route.upsert({ where: { id: route.id }, update: derived, create: route });
  }

  // Демонстраційні відгуки — лише в нову базу: якщо адміністратор видалив усі, перезапуск їх не повертає
  if (emptyDb) {
    const now = new Date();
    await client.review.createMany({
      data: reviews.map((r) => ({
        routeId: r.route,
        authorName: r.name,
        rating: r.rating,
        text: r.text,
        status: ReviewStatus.PUBLISHED,
        publishedAt: now
      }))
    });
  }
}

// Запуск як скрипта, а не імпорт із тестів
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const prisma = new PrismaClient();
  seed(prisma)
    .then(async () => {
      const [regions, routes, reviews] = await Promise.all([prisma.region.count(), prisma.route.count(), prisma.review.count()]);
      console.log(`Seed: регіонів ${regions}, маршрутів ${routes}, відгуків ${reviews}`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
