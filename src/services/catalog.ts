/* Каталог: регіони, маршрути (пошук, фільтри, сортування, пагінація) і опубліковані відгуки. */

import { Difficulty, Prisma, ReviewStatus, type PrismaClient } from '@prisma/client';
import { escapeLike, normalizeSearch } from '../domain/catalog.js';
import { notFound } from '../http-error.js';
import type { ReviewsQuery, RoutesQuery } from '../schemas/catalog.js';
import { toRegionJson, toReviewJson, toRouteJson } from './serializers.js';

const DIFFICULTY: Record<'easy' | 'medium' | 'hard', Difficulty> = {
  easy: Difficulty.EASY,
  medium: Difficulty.MEDIUM,
  hard: Difficulty.HARD
};

// Останній ключ — id: однаковий порядок між сторінками навіть за рівних значень
const ORDER: Record<RoutesQuery['sort'], Prisma.RouteOrderByWithRelationInput[]> = {
  popular: [{ popularity: 'desc' }, { id: 'asc' }],
  days: [{ days: 'asc' }, { distanceKm: 'asc' }, { id: 'asc' }],
  distance: [{ distanceKm: 'asc' }, { id: 'asc' }],
  peak: [{ peakM: 'desc' }, { id: 'asc' }]
};

const published = { status: ReviewStatus.PUBLISHED };

export function routesWhere(query: RoutesQuery): Prisma.RouteWhereInput {
  const q = query.q ? normalizeSearch(query.q) : '';
  return {
    ...(q && { searchText: { contains: escapeLike(q) } }),
    ...(query.region !== 'all' && { regionId: query.region }),
    ...(query.difficulty !== 'all' && { difficulty: DIFFICULTY[query.difficulty] }),
    ...(query.days === '1' && { days: 1 }),
    ...(query.days === '2-3' && { days: { gte: 2, lte: 3 } }),
    ...(query.budget > 0 && { estimatePerPerson: { lte: query.budget } })
  };
}

export async function listRoutes(prisma: PrismaClient, query: RoutesQuery) {
  const where = routesWhere(query);
  const [total, routes] = await prisma.$transaction([
    prisma.route.count({ where }),
    prisma.route.findMany({
      where,
      orderBy: ORDER[query.sort],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      include: { region: { select: { name: true } } }
    })
  ]);
  return {
    items: routes.map((route) => ({ ...toRouteJson(route), regionName: route.region.name })),
    page: query.page,
    limit: query.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.limit))
  };
}

export async function getRoute(prisma: PrismaClient, id: string) {
  const route = await prisma.route.findUnique({
    where: { id },
    include: {
      region: true,
      reviews: { where: published, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }] }
    }
  });
  if (!route) throw notFound('Такого маршруту немає.');

  const ratings = route.reviews.map((r) => r.rating);
  const average = ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null;
  return {
    route: toRouteJson(route),
    region: toRegionJson(route.region),
    reviews: route.reviews.map(toReviewJson),
    rating: { average, count: ratings.length }
  };
}

export async function listRegions(prisma: PrismaClient) {
  const regions = await prisma.region.findMany({
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: { _count: { select: { routes: true } } }
  });
  return regions.map((region) => ({ ...toRegionJson(region), routeCount: region._count.routes }));
}

export async function getRegion(prisma: PrismaClient, id: string) {
  const region = await prisma.region.findUnique({
    where: { id },
    include: { routes: { orderBy: [{ popularity: 'desc' }, { id: 'asc' }] } }
  });
  if (!region) throw notFound('Такого регіону немає.');
  return { region: toRegionJson(region), routes: region.routes.map(toRouteJson) };
}

export async function listReviews(prisma: PrismaClient, query: ReviewsQuery) {
  const reviews = await prisma.review.findMany({
    where: { ...published, ...(query.route && { routeId: query.route }) },
    orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
    take: query.limit
  });
  return reviews.map(toReviewJson);
}

/** Увесь каталог одним запитом — у форматі data/data.json, який сайт уже вміє читати */
export async function getCatalog(prisma: PrismaClient) {
  const [regions, routes, reviews] = await prisma.$transaction([
    prisma.region.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
    prisma.route.findMany({ orderBy: ORDER.popular }),
    prisma.review.findMany({ where: published, orderBy: { id: 'asc' } })
  ]);
  return {
    regions: regions.map(toRegionJson),
    routes: routes.map(toRouteJson),
    reviews: reviews.map(toReviewJson)
  };
}
