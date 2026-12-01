/* Особисте користувача: /api/me/… — лише з токеном акаунта (Authorization: Bearer <токен>). */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { UserAuth } from './auth/user-auth.js';
import { IdParam } from './schemas/admin.js';
import { SaveTripBody } from './schemas/trip.js';
import { deleteSavedTrip, listSavedTrips, saveTrip } from './services/saved-trips.js';
import { listUserReviews } from './services/reviews.js';

export interface MeRouteDeps {
  prisma: PrismaClient;
  auth: UserAuth;
  /** Скільки збережень дозволено з однієї IP */
  saveLimiter: RequestHandler;
}

export function meRouter({ prisma, auth, saveLimiter }: MeRouteDeps): Router {
  const router = Router();

  router.use(auth.requireUser, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const userId = (res: { locals: Record<string, unknown> }) => res.locals.userId as number;

  router.get('/trips', async (_req, res) => {
    res.json(await listSavedTrips(prisma, userId(res)));
  });

  router.post('/trips', saveLimiter, async (req, res) => {
    res.status(201).json(await saveTrip(prisma, userId(res), SaveTripBody.parse(req.body)));
  });

  router.delete('/trips/:id', async (req, res) => {
    await deleteSavedTrip(prisma, userId(res), IdParam.parse(req.params.id));
    res.status(204).end();
  });

  // «Мої відгуки»: зокрема ті, що ще чекають перевірки чи відхилені
  router.get('/reviews', async (_req, res) => {
    res.json(await listUserReviews(prisma, userId(res)));
  });

  return router;
}
