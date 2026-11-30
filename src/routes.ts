/* Маршрути API. Поки що лише перевірка стану; каталог, походи й заявки додаються на наступних етапах. */

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

export interface ApiDeps {
  prisma: PrismaClient;
}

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

  return router;
}
