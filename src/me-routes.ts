/* Особисте користувача: /api/me/… — лише з токеном акаунта (Authorization: Bearer <токен>). */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { UserAuth } from './auth/user-auth.js';
import { IdParam } from './schemas/admin.js';
import { ChangePasswordBody, DeleteAccountBody, ProfileBody } from './schemas/auth.js';
import { changePassword, deleteAccount, updateProfile } from './services/auth.js';
import { RenameTripBody, SaveTripBody } from './schemas/trip.js';
import { deleteSavedTrip, listSavedTrips, renameSavedTrip, saveTrip } from './services/saved-trips.js';
import { EditReviewBody } from './schemas/reviews.js';
import { deleteUserReview, editUserReview, listUserReviews } from './services/reviews.js';
import { notifyInBackground, silentNotifier, type Notifier } from './notify/notifier.js';

export interface MeRouteDeps {
  prisma: PrismaClient;
  auth: UserAuth;
  /** Скільки збережень дозволено з однієї IP */
  saveLimiter: RequestHandler;
  /** Скільки невдалих перевірок пароля (зміна пароля, видалення акаунта) дозволено з однієї IP */
  passwordLimiter: RequestHandler;
  /** Сповіщення модератору (відхилений відгук змінено й знову чекає перевірки) */
  notifier?: Notifier;
}

export function meRouter({ prisma, auth, saveLimiter, passwordLimiter, notifier = silentNotifier }: MeRouteDeps): Router {
  const router = Router();

  router.use(auth.requireUser, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const userId = (res: { locals: Record<string, unknown> }) => res.locals.userId as number;

  // ---------- Профіль ----------

  router.patch('/profile', async (req, res) => {
    res.json(await updateProfile(prisma, userId(res), ProfileBody.parse(req.body)));
  });

  // Новий пароль → новий токен для цього пристрою; старі токени на інших пристроях перестають діяти
  router.post('/password', passwordLimiter, async (req, res) => {
    res.json(await changePassword(prisma, auth, userId(res), ChangePasswordBody.parse(req.body)));
  });

  // Видалення акаунта (з паролем у тілі запиту)
  router.delete('/', passwordLimiter, async (req, res) => {
    await deleteAccount(prisma, userId(res), DeleteAccountBody.parse(req.body));
    res.status(204).end();
  });

  // ---------- Мої походи ----------

  router.get('/trips', async (_req, res) => {
    res.json(await listSavedTrips(prisma, userId(res)));
  });

  router.post('/trips', saveLimiter, async (req, res) => {
    res.status(201).json(await saveTrip(prisma, userId(res), SaveTripBody.parse(req.body)));
  });

  // Перейменувати свій похід: { title }; порожній рядок чи null прибирає назву
  router.patch('/trips/:id', async (req, res) => {
    const id = IdParam.parse(req.params.id);
    res.json(await renameSavedTrip(prisma, userId(res), id, RenameTripBody.parse(req.body).title));
  });

  router.delete('/trips/:id', async (req, res) => {
    await deleteSavedTrip(prisma, userId(res), IdParam.parse(req.params.id));
    res.status(204).end();
  });

  // «Мої відгуки»: зокрема ті, що ще чекають перевірки чи відхилені
  router.get('/reviews', async (_req, res) => {
    res.json(await listUserReviews(prisma, userId(res)));
  });

  // Змінити відгук, що чекає перевірки чи відхилений (опублікований — 409); після зміни він знову на перевірці
  router.patch('/reviews/:id', saveLimiter, async (req, res) => {
    res.json(await editUserReview(prisma, userId(res), IdParam.parse(req.params.id), EditReviewBody.parse(req.body), (html) =>
      notifyInBackground(notifier, html, req.log ?? console)
    ));
  });

  router.delete('/reviews/:id', async (req, res) => {
    await deleteUserReview(prisma, userId(res), IdParam.parse(req.params.id));
    res.status(204).end();
  });

  return router;
}
