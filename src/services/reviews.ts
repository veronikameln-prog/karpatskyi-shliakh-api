/* Відгуки: список маршруту з пагінацією й рейтингом, найкращі для головної, нові — на премодерацію. */

import { ReviewStatus, type PrismaClient } from '@prisma/client';
import { notFound } from '../http-error.js';
import type { ReviewBody, RouteReviewsQuery } from '../schemas/reviews.js';
import { reviewMessage } from '../notify/messages.js';
import { toReviewJson } from './serializers.js';

/** Куди надіслати сповіщення (Telegram); у тестах і без налаштувань — нікуди */
export type Notify = (html: string) => void;

const published = { status: ReviewStatus.PUBLISHED };
const newestFirst = [{ publishedAt: 'desc' as const }, { id: 'desc' as const }];

export const REVIEW_ACCEPTED = "Дякуємо! Відгук з'явиться на сайті після перевірки модератором.";

async function findRoute(prisma: PrismaClient, routeId: string) {
  const route = await prisma.route.findUnique({ where: { id: routeId }, select: { id: true, name: true } });
  if (!route) throw notFound('Такого маршруту немає.');
  return route;
}

export async function listRouteReviews(prisma: PrismaClient, routeId: string, { page, limit }: RouteReviewsQuery) {
  await findRoute(prisma, routeId);
  const where = { routeId, ...published };
  const [total, reviews, stats] = await prisma.$transaction([
    prisma.review.count({ where }),
    prisma.review.findMany({ where, orderBy: newestFirst, skip: (page - 1) * limit, take: limit }),
    prisma.review.aggregate({ where, _avg: { rating: true } })
  ]);
  const average = stats._avg.rating === null ? null : Math.round(stats._avg.rating * 10) / 10;
  return {
    items: reviews.map(toReviewJson),
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
    hasNext: page * limit < total,
    rating: { average, count: total }
  };
}

/** Для головної сторінки: свіжі опубліковані відгуки з оцінкою 4–5 */
export async function featuredReviews(prisma: PrismaClient, limit: number) {
  const reviews = await prisma.review.findMany({ where: { ...published, rating: { gte: 4 } }, orderBy: newestFirst, take: limit });
  return reviews.map(toReviewJson);
}

/** Новий відгук іде на премодерацію: на сайті з'явиться лише після схвалення */
export async function createReview(prisma: PrismaClient, routeId: string, body: ReviewBody, notify: Notify = () => {}, userId?: number) {
  const route = await findRoute(prisma, routeId);
  // Бот заповнив пастку — відповідаємо як зазвичай, але нічого не зберігаємо
  if (body.website) return { id: null, status: 'pending' as const, message: REVIEW_ACCEPTED };
  // Акаунт могли видалити, поки токен ще живий, — тоді відгук просто без автора-акаунта
  const authorId = userId && (await prisma.user.count({ where: { id: userId } })) ? userId : null;
  const review = await prisma.review.create({
    data: { routeId, userId: authorId, authorName: body.name, rating: body.rating, text: body.text, status: ReviewStatus.PENDING }
  });
  notify(reviewMessage(review, route.name));
  return { id: review.id, status: 'pending' as const, message: REVIEW_ACCEPTED };
}

const STATUS_OUT = { PENDING: 'pending', PUBLISHED: 'published', REJECTED: 'rejected' } as const;

/** «Мої відгуки» в акаунті: усі відгуки користувача з їхнім статусом модерації, найновіші першими */
export async function listUserReviews(prisma: PrismaClient, userId: number) {
  const reviews = await prisma.review.findMany({
    where: { userId },
    include: { route: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
  return {
    items: reviews.map((review) => ({
      id: review.id,
      route: review.routeId,
      routeName: review.route.name,
      rating: review.rating,
      text: review.text,
      status: STATUS_OUT[review.status],
      createdAt: review.createdAt.toISOString(),
      publishedAt: review.publishedAt?.toISOString() ?? null
    }))
  };
}
