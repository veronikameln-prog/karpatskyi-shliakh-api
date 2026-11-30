/* Маршрути API: стан сервера й каталог. Конструктор, заявки й акаунти додаються на наступних етапах. */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import { ReviewsQuery, RoutesQuery, SlugParam } from './schemas/catalog.js';
import { getCatalog, getRegion, getRoute, listRegions, listReviews, listRoutes } from './services/catalog.js';

export interface ApiDeps {
  prisma: PrismaClient;
}

/** Каталог змінюється рідко: браузер і CDN можуть тримати відповідь хвилину, а ще 5 хвилин — віддавати стару, поки оновлюють */
const cacheCatalog: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  next();
};

export function apiRouter({ prisma }: ApiDeps): Router {
  const router = Router();

  // Хостинг і моніторинг перевіряють, чи сервер живий і чи доступна база
  router.get('/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'unavailable' });
    }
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

  return router;
}
