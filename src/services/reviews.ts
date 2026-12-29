/* Відгуки: список маршруту з пагінацією й рейтингом, найкращі для головної, нові — на премодерацію. */

import { ReviewStatus, type PrismaClient, type Review } from '@prisma/client';
import { conflict, notFound } from '../http-error.js';
import type { EditReviewBody, ReviewBody, RouteReviewsQuery } from '../schemas/reviews.js';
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

type ReviewWithRoute = Review & { route: { name: string } };
const withRouteName = { route: { select: { name: true } } } as const;

/** Відгук у «Моїх відгуках»: зі статусом модерації й назвою маршруту */
const userReviewJson = (review: ReviewWithRoute) => ({
  id: review.id,
  route: review.routeId,
  routeName: review.route.name,
  rating: review.rating,
  text: review.text,
  status: STATUS_OUT[review.status],
  createdAt: review.createdAt.toISOString(),
  publishedAt: review.publishedAt?.toISOString() ?? null
});

/** «Мої відгуки» в акаунті: усі відгуки користувача з їхнім статусом модерації, найновіші першими */
export async function listUserReviews(prisma: PrismaClient, userId: number) {
  const reviews = await prisma.review.findMany({
    where: { userId },
    include: withRouteName,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
  return { items: reviews.map(userReviewJson) };
}

/** Свій відгук; чужий поводиться так само, як неіснуючий */
async function findOwnReview(prisma: PrismaClient, userId: number, id: number) {
  const review = await prisma.review.findFirst({ where: { id, userId } });
  if (!review) throw notFound('Відгук не знайдено.');
  return review;
}

/**
 * Змінити свій відгук. Опублікований уже перевірений модератором — його можна лише видалити.
 * Відхилений після зміни знову йде на перевірку.
 */
export async function editUserReview(prisma: PrismaClient, userId: number, id: number, body: EditReviewBody, notify: Notify = () => {}) {
  const review = await findOwnReview(prisma, userId, id);
  // Умова в самому UPDATE: якщо модератор схвалив відгук цієї ж миті, правка не зніме його із сайту
  const { count } = await prisma.review.updateMany({
    where: { id, userId, status: { not: ReviewStatus.PUBLISHED } },
    data: { rating: body.rating, text: body.text, status: ReviewStatus.PENDING }
  });
  if (!count) {
    await findOwnReview(prisma, userId, id);
    throw conflict('REVIEW_PUBLISHED', 'Опублікований відгук змінити не можна — його можна лише видалити й написати новий.');
  }
  const updated = await prisma.review.findUnique({ where: { id }, include: withRouteName });
  if (!updated) throw notFound('Відгук не знайдено.');
  if (review.status === ReviewStatus.REJECTED) notify(reviewMessage(updated, updated.route.name, 'Відхилений відгук змінено — знову на модерацію'));
  return userReviewJson(updated);
}

/** Видалити свій відгук (у будь-якому статусі) */
export async function deleteUserReview(prisma: PrismaClient, userId: number, id: number) {
  await findOwnReview(prisma, userId, id);
  await prisma.review.delete({ where: { id } });
}
