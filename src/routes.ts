/* Маршрути API: стан сервера, каталог, відгуки, конструктор походу, плани за посиланням і форми. */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import { notifyInBackground, type Notifier } from './notify/notifier.js';
import { ReviewsQuery, RoutesQuery, SlugParam } from './schemas/catalog.js';
import { ContactBody, TripParams, TripRequestBody } from './schemas/trip.js';
import { getCatalog, getRegion, getRoute, listRegions, listReviews, listRoutes } from './services/catalog.js';
import { FeaturedQuery, ReviewBody, RouteReviewsQuery } from './schemas/reviews.js';
import { createContactMessage, createTripRequest, quoteTrip } from './services/trips.js';
import { createReview, featuredReviews, listRouteReviews } from './services/reviews.js';
import { createPlan, getPlan } from './services/plans.js';
import { openApiDocument } from './openapi.js';
import { readFileSync } from 'node:fs';

/** Версія з package.json (src/ і dist/ лежать на одному рівні під коренем проєкту) */
const packageVersion = () => (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

export interface ApiDeps {
  prisma: PrismaClient;
  /** Ліміт на розрахунки конструктора (часті, але дешеві) */
  quoteLimiter: RequestHandler;
  /** Ліміт на заявки й повідомлення (рідкі; захист від спаму) */
  writeLimiter: RequestHandler;
  /** Сповіщення про нові відгуки, заявки й повідомлення */
  notifier: Notifier;
  /** Хто надсилає (необов'язково): id користувача з дійсного токена акаунта або null */
  userIdOf?: (token: string) => Promise<number | null>;
}

/** Каталог змінюється рідко: браузер і CDN можуть тримати відповідь хвилину, а ще 5 хвилин — віддавати стару, поки оновлюють */
const cacheCatalog: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  next();
};

export function apiRouter({ prisma, quoteLimiter, writeLimiter, notifier, userIdOf }: ApiDeps): Router {
  const router = Router();
  /** Вхід тут необов'язковий: дійсний токен акаунта — запам'ятовуємо автора; немає, недійсний,
      акаунт видалено чи заблоковано — відгук чи заявка від гостя (без прив'язки до акаунта) */
  const optionalUserId = async (req: { headers: { authorization?: string } }) => {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    return scheme === 'Bearer' && token && userIdOf ? ((await userIdOf(token)) ?? undefined) : undefined;
  };
  // Надсилаємо у фоні: збій Telegram не ламає збереження, лише пишеться в лог
  const notifyFor = (req: { log?: { error: (obj: object, msg: string) => void } }) => (html: string) =>
    notifyInBackground(notifier, html, req.log ?? console);

  // Хостинг і моніторинг перевіряють, чи сервер живий і чи доступна база
  router.get('/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'unavailable' });
    }
  });

  // Опис API (OpenAPI 3.1) — будується один раз, при першому запиті
  let openApi: ReturnType<typeof openApiDocument> | undefined;
  router.get('/openapi.json', (_req, res) => {
    openApi ??= openApiDocument(packageVersion());
    res.set('Cache-Control', 'public, max-age=3600').json(openApi);
  });

  router.get('/catalog', cacheCatalog, async (_req, res) => {
    res.json(await getCatalog(prisma));
  });

  router.get('/regions', cacheCatalog, async (_req, res) => {
    res.json(await listRegions(prisma));
  });

  router.get('/regions/:id', cacheCatalog, async (req, res) => {
    res.json(await getRegion(prisma, SlugParam.parse(req.params.id)));
  });

  router.get('/routes', cacheCatalog, async (req, res) => {
    res.json(await listRoutes(prisma, RoutesQuery.parse(req.query)));
  });

  router.get('/routes/:id', cacheCatalog, async (req, res) => {
    res.json(await getRoute(prisma, SlugParam.parse(req.params.id)));
  });

  router.get('/reviews', cacheCatalog, async (req, res) => {
    res.json(await listReviews(prisma, ReviewsQuery.parse(req.query)));
  });

  // Відгуки маршруту: без кешу, щоб щойно схвалений відгук з'являвся одразу
  router.get('/routes/:id/reviews', async (req, res) => {
    res.json(await listRouteReviews(prisma, SlugParam.parse(req.params.id), RouteReviewsQuery.parse(req.query)));
  });

  // Новий відгук — на премодерацію (202: прийнято, але ще не опубліковано)
  router.post('/routes/:id/reviews', writeLimiter, async (req, res) => {
    res.status(202).json(await createReview(prisma, SlugParam.parse(req.params.id), ReviewBody.parse(req.body), notifyFor(req), await optionalUserId(req)));
  });

  // Найкращі відгуки для головної сторінки
  router.get('/reviews/featured', cacheCatalog, async (req, res) => {
    res.json(await featuredReviews(prisma, FeaturedQuery.parse(req.query).limit));
  });

  // Конструктор: розрахунок вартості, попередження й підібрані маршрути
  router.post('/trips/quote', quoteLimiter, async (req, res) => {
    res.json(await quoteTrip(prisma, TripParams.parse(req.body)));
  });

  // Заявка на похід із конструктора
  router.post('/trips/requests', writeLimiter, async (req, res) => {
    res.status(201).json(await createTripRequest(prisma, TripRequestBody.parse(req.body), notifyFor(req), await optionalUserId(req)));
  });

  // Зберегти план із конструктора й отримати коротке посилання
  router.post('/plans', writeLimiter, async (req, res) => {
    const plan = await createPlan(prisma, TripParams.parse(req.body));
    res.status(201).location(`/api/plans/${plan.id}`).json(plan);
  });

  router.get('/plans/:id', async (req, res) => {
    res.json(await getPlan(prisma, req.params.id));
  });

  // Форма «Напиши нам» на сторінці «Про нас»
  router.post('/contact', writeLimiter, async (req, res) => {
    res.status(201).json(await createContactMessage(prisma, ContactBody.parse(req.body), notifyFor(req)));
  });

  return router;
}
