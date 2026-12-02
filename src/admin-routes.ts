/* Маршрути адмінки: /api/admin/…
   login відкритий (але з жорстким лімітом невдалих спроб), усе інше — лише з дійсним токеном.
   demo-login (якщо увімкнено) видає токен «лише перегляд»: контакти знеособлено, зміни заборонено. */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import { unauthorized, type AdminAuth } from './auth/admin-auth.js';
import { HttpError } from './http-error.js';
import { IdParam, LoginInput, RequestStatusUpdate, RequestsAdminQuery, ReviewStatusUpdate, ReviewsAdminQuery, UserBlockUpdate, UsersAdminQuery } from './schemas/admin.js';
import {
  adminSummary,
  deleteReview,
  deleteUser,
  setUserBlocked,
  listContactMessages,
  listReviewsAdmin,
  listTripRequests,
  listUsers,
  updateContactMessageStatus,
  updateReviewStatus,
  updateTripRequestStatus
} from './services/admin.js';
import { maskContactMessage, maskReview, maskTripRequest, maskUser } from './services/demo-mask.js';

export interface AdminRouteDeps {
  prisma: PrismaClient;
  auth: AdminAuth;
  /** Обмеження невдалих спроб входу з однієї IP */
  loginLimiter: RequestHandler;
  /** Демо-вхід без пароля; undefined — вимкнено */
  demoLimiter?: RequestHandler;
}

export function adminRouter({ prisma, auth, loginLimiter, demoLimiter }: AdminRouteDeps): Router {
  const router = Router();

  router.post('/login', loginLimiter, (req, res) => {
    const { password } = LoginInput.parse(req.body);
    if (!auth.checkPassword(password)) throw unauthorized('Неправильний пароль.');
    res.json(auth.issueToken('admin'));
  });

  if (demoLimiter) {
    router.post('/demo-login', demoLimiter, (_req, res) => {
      res.json(auth.issueToken('demo'));
    });
  } else {
    router.post('/demo-login', () => {
      throw new HttpError(403, 'DEMO_DISABLED', 'Демо-вхід вимкнено на сервері.');
    });
  }

  router.use(auth.requireAdmin);
  // Відповіді з персональними даними не кешуємо ніде
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const isDemo = (locals: Record<string, unknown>) => locals.adminRole === 'demo';

  router.get('/summary', async (_req, res) => {
    res.json({ ...(await adminSummary(prisma)), role: res.locals.adminRole });
  });

  // ---------- Відгуки ----------
  router.get('/reviews', async (req, res) => {
    const page = await listReviewsAdmin(prisma, ReviewsAdminQuery.parse(req.query));
    res.json(isDemo(res.locals) ? { ...page, items: page.items.map(maskReview) } : page);
  });

  router.patch('/reviews/:id', auth.forbidDemo, async (req, res) => {
    const { status } = ReviewStatusUpdate.parse(req.body);
    res.json(await updateReviewStatus(prisma, IdParam.parse(req.params.id), status));
  });

  router.delete('/reviews/:id', auth.forbidDemo, async (req, res) => {
    await deleteReview(prisma, IdParam.parse(req.params.id));
    res.status(204).end();
  });

  // ---------- Заявки на похід ----------
  router.get('/requests', async (req, res) => {
    const page = await listTripRequests(prisma, RequestsAdminQuery.parse(req.query));
    res.json(isDemo(res.locals) ? { ...page, items: page.items.map(maskTripRequest) } : page);
  });

  router.patch('/requests/:id', auth.forbidDemo, async (req, res) => {
    const { status } = RequestStatusUpdate.parse(req.body);
    res.json(await updateTripRequestStatus(prisma, IdParam.parse(req.params.id), status));
  });

  // ---------- Акаунти користувачів ----------
  // Список без паролів; у демо-режимі імена й email знеособлено, а блокувати й видаляти не можна
  router.get('/users', async (req, res) => {
    const page = await listUsers(prisma, UsersAdminQuery.parse(req.query));
    res.json(isDemo(res.locals) ? { ...page, items: page.items.map(maskUser) } : page);
  });

  router.patch('/users/:id', auth.forbidDemo, async (req, res) => {
    const { blocked } = UserBlockUpdate.parse(req.body);
    res.json(await setUserBlocked(prisma, IdParam.parse(req.params.id), blocked));
  });

  router.delete('/users/:id', auth.forbidDemo, async (req, res) => {
    await deleteUser(prisma, IdParam.parse(req.params.id));
    res.status(204).end();
  });

  // ---------- Повідомлення з форми ----------

  router.get('/messages', async (req, res) => {
    const page = await listContactMessages(prisma, RequestsAdminQuery.parse(req.query));
    res.json(isDemo(res.locals) ? { ...page, items: page.items.map(maskContactMessage) } : page);
  });

  router.patch('/messages/:id', auth.forbidDemo, async (req, res) => {
    const { status } = RequestStatusUpdate.parse(req.body);
    res.json(await updateContactMessageStatus(prisma, IdParam.parse(req.params.id), status));
  });

  return router;
}
