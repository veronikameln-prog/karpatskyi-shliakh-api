/* Дані для адмінки: модерація відгуків, заявки на похід і повідомлення з форми.
   Назовні статуси — у нижньому регістрі (pending, in_progress), як їх приймає API. */

import { Prisma, type ContactMessage, type PrismaClient, type RequestStatus, type Review, type ReviewStatus, type TripRequest, type User } from '@prisma/client';
import { escapeLike } from '../domain/catalog.js';
import { conflict, notFound } from '../http-error.js';
import { REQUEST_STATUSES, REVIEW_STATUSES, type RequestStatusKey, type ReviewStatusKey, type ReviewStatusUpdate } from '../schemas/admin.js';

const lower = (value: string) => value.toLowerCase();
const reviewToDb = (status: ReviewStatusKey) => status.toUpperCase() as ReviewStatus;
const requestToDb = (status: RequestStatusKey) => status.toUpperCase() as RequestStatus;

interface PageQuery<S> {
  status?: S;
  page: number;
  pageSize: number;
}

const newestFirst = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
const pageMeta = (page: number, pageSize: number, total: number) => ({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });

/** Лічильники за статусами для вкладок: { pending: 3, published: 10, rejected: 1 } */
function countsFrom<K extends string>(keys: readonly K[], grouped: { status: string; _count: { _all: number } }[]) {
  const counts = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const row of grouped) counts[lower(row.status) as K] = row._count._all;
  return counts;
}

/** Видалений або неіснуючий запис → 404 замість 500 */
async function orNotFound<T>(promise: Promise<T>, message: string): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw notFound(message);
    throw error;
  }
}

// ---------- Відгуки ----------

export const reviewDto = (review: Review & { route: { name: string } }) => ({
  id: review.id,
  route: review.routeId,
  routeName: review.route.name,
  name: review.authorName,
  rating: review.rating,
  text: review.text,
  status: lower(review.status),
  fromAccount: review.userId !== null,
  createdAt: review.createdAt.toISOString(),
  publishedAt: review.publishedAt?.toISOString() ?? null
});
export type ReviewDto = ReturnType<typeof reviewDto>;

export async function listReviewsAdmin(prisma: PrismaClient, { status, page, pageSize }: PageQuery<ReviewStatusKey>) {
  const where = status ? { status: reviewToDb(status) } : {};
  const [items, total, grouped] = await prisma.$transaction([
    prisma.review.findMany({ where, include: { route: { select: { name: true } } }, orderBy: newestFirst, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.review.count({ where }),
    prisma.review.groupBy({ by: ['status'], orderBy: { status: 'asc' }, _count: { _all: true } })
  ]);
  return { items: items.map(reviewDto), ...pageMeta(page, pageSize, total), counts: countsFrom(REVIEW_STATUSES, grouped as never) };
}

const noSuchReview = 'Такого відгуку немає.';

/** Схвалення ставить дату публікації (з неї рахується порядок на сайті); відхилення чи повернення — прибирає.
    Повторне схвалення дату не змінює: інакше старий відгук стрибнув би на початок списку. */
export async function updateReviewStatus(prisma: PrismaClient, id: number, { status, seen }: ReviewStatusUpdate) {
  const current = await prisma.review.findUnique({ where: { id }, select: { publishedAt: true } });
  if (!current) throw notFound(noSuchReview);
  try {
    const review = await prisma.review.update({
      // seen в умові самого UPDATE: правка автора не проскочить між перевіркою і публікацією
      where: { id, ...(seen && { rating: seen.rating, text: seen.text }) },
      data: { status: reviewToDb(status), publishedAt: status === 'published' ? (current.publishedAt ?? new Date()) : null },
      include: { route: { select: { name: true } } }
    });
    return reviewDto(review);
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) throw error;
    if (await prisma.review.count({ where: { id } })) throw conflict('REVIEW_CHANGED', 'Автор щойно змінив цей відгук. Прочитай нову версію.');
    throw notFound(noSuchReview);
  }
}

export async function deleteReview(prisma: PrismaClient, id: number) {
  await orNotFound(prisma.review.delete({ where: { id } }), noSuchReview);
}

// ---------- Заявки на похід ----------

export const tripRequestDto = (request: TripRequest) => ({
  id: request.id,
  status: lower(request.status),
  name: request.name,
  email: request.email,
  phone: request.phone,
  comment: request.comment,
  fromAccount: request.userId !== null,
  region: request.regionId,
  days: request.days,
  people: request.people,
  difficulty: lower(request.difficulty),
  stay: lower(request.stay),
  extras: (['guide', 'rent', 'transfer'] as const).filter((key) => request[key]),
  total: request.total,
  createdAt: request.createdAt.toISOString()
});
export type TripRequestDto = ReturnType<typeof tripRequestDto>;

export async function listTripRequests(prisma: PrismaClient, { status, page, pageSize }: PageQuery<RequestStatusKey>) {
  const where = status ? { status: requestToDb(status) } : {};
  const [items, total, grouped] = await prisma.$transaction([
    prisma.tripRequest.findMany({ where, orderBy: newestFirst, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.tripRequest.count({ where }),
    prisma.tripRequest.groupBy({ by: ['status'], orderBy: { status: 'asc' }, _count: { _all: true } })
  ]);
  return { items: items.map(tripRequestDto), ...pageMeta(page, pageSize, total), counts: countsFrom(REQUEST_STATUSES, grouped as never) };
}

export async function updateTripRequestStatus(prisma: PrismaClient, id: number, status: RequestStatusKey) {
  const request = await orNotFound(prisma.tripRequest.update({ where: { id }, data: { status: requestToDb(status) } }), 'Такої заявки немає.');
  return tripRequestDto(request);
}

// ---------- Повідомлення з форми ----------

export const contactMessageDto = (message: ContactMessage) => ({
  id: message.id,
  status: lower(message.status),
  name: message.name,
  email: message.email,
  phone: message.phone,
  message: message.message,
  createdAt: message.createdAt.toISOString()
});
export type ContactMessageDto = ReturnType<typeof contactMessageDto>;

export async function listContactMessages(prisma: PrismaClient, { status, page, pageSize }: PageQuery<RequestStatusKey>) {
  const where = status ? { status: requestToDb(status) } : {};
  const [items, total, grouped] = await prisma.$transaction([
    prisma.contactMessage.findMany({ where, orderBy: newestFirst, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.contactMessage.count({ where }),
    prisma.contactMessage.groupBy({ by: ['status'], orderBy: { status: 'asc' }, _count: { _all: true } })
  ]);
  return { items: items.map(contactMessageDto), ...pageMeta(page, pageSize, total), counts: countsFrom(REQUEST_STATUSES, grouped as never) };
}

export async function updateContactMessageStatus(prisma: PrismaClient, id: number, status: RequestStatusKey) {
  const message = await orNotFound(prisma.contactMessage.update({ where: { id }, data: { status: requestToDb(status) } }), 'Такого повідомлення немає.');
  return contactMessageDto(message);
}

// ---------- Зведення ----------

/** Скільки чекає уваги: для бейджів на вкладках адмінки */
export async function adminSummary(prisma: PrismaClient) {
  const [pendingReviews, newRequests, newMessages, users] = await prisma.$transaction([
    prisma.review.count({ where: { status: 'PENDING' } }),
    prisma.tripRequest.count({ where: { status: 'NEW' } }),
    prisma.contactMessage.count({ where: { status: 'NEW' } }),
    prisma.user.count()
  ]);
  return { pendingReviews, newRequests, newMessages, users };
}

// ---------- Користувачі ----------

const userWithCounts = { _count: { select: { savedTrips: true, reviews: true, tripRequests: true } } } as const;

export const adminUserDto = (user: User & { _count: { savedTrips: number; reviews: number; tripRequests: number } }) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  createdAt: user.createdAt.toISOString(),
  blocked: user.blockedAt !== null,
  blockedAt: user.blockedAt?.toISOString() ?? null,
  trips: user._count.savedTrips,
  reviews: user._count.reviews,
  requests: user._count.tripRequests
});
export type AdminUserDto = ReturnType<typeof adminUserDto>;

/** Список акаунтів (без хешів паролів), найновіші першими; пошук за ім'ям чи email, фільтр за блокуванням */
export async function listUsers(prisma: PrismaClient, { q, blocked, page, pageSize }: { q?: string; blocked?: boolean; page: number; pageSize: number }) {
  const where: Prisma.UserWhereInput = {
    ...(q ? { OR: [{ name: { contains: escapeLike(q), mode: 'insensitive' } }, { email: { contains: escapeLike(q), mode: 'insensitive' } }] } : {}),
    ...(blocked === undefined ? {} : { blockedAt: blocked ? { not: null } : null })
  };
  const [items, total] = await prisma.$transaction([
    prisma.user.findMany({ where, include: userWithCounts, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.user.count({ where })
  ]);
  return { items: items.map(adminUserDto), ...pageMeta(page, pageSize, total) };
}

const noSuchUser = 'Такого користувача немає.';

/** Блокування: людина не може увійти, а її чинні токени перестають діяти (див. isCurrent у app.ts).
    Повторне блокування не змінює дату першого. */
export async function setUserBlocked(prisma: PrismaClient, id: number, blocked: boolean) {
  const user = await prisma.user.findUnique({ where: { id }, select: { blockedAt: true } });
  if (!user) throw notFound(noSuchUser);
  const blockedAt = blocked ? (user.blockedAt ?? new Date()) : null;
  const updated = await orNotFound(prisma.user.update({ where: { id }, data: { blockedAt }, include: userWithCounts }), noSuchUser);
  return adminUserDto(updated);
}

/** Як видалення акаунта самим користувачем: збережені походи зникають (каскад),
    відгуки й заявки лишаються без прив'язки до акаунта (userId → null) */
export async function deleteUser(prisma: PrismaClient, id: number) {
  await orNotFound(prisma.user.delete({ where: { id } }), noSuchUser);
}
