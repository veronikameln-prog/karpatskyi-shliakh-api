/* Акаунти користувачів: /api/auth/…
   register і login відкриті (з лімітами), me — лише з токеном у заголовку Authorization: Bearer <токен>. */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { UserAuth } from './auth/user-auth.js';
import { LoginBody, RegisterBody } from './schemas/auth.js';
import { login, me, register } from './services/auth.js';

export interface AuthRouteDeps {
  prisma: PrismaClient;
  auth: UserAuth;
  /** Скільки акаунтів можна створити з однієї IP */
  registerLimiter: RequestHandler;
  /** Скільки невдалих входів дозволено з однієї IP */
  loginLimiter: RequestHandler;
}

export function authRouter({ prisma, auth, registerLimiter, loginLimiter }: AuthRouteDeps): Router {
  const router = Router();

  // Відповіді з токеном і особистими даними не кешуємо
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/register', registerLimiter, async (req, res) => {
    res.status(201).json(await register(prisma, auth, RegisterBody.parse(req.body)));
  });

  router.post('/login', loginLimiter, async (req, res) => {
    res.json(await login(prisma, auth, LoginBody.parse(req.body)));
  });

  router.get('/me', auth.requireUser, async (_req, res) => {
    res.json(await me(prisma, res.locals.userId as number));
  });

  return router;
}
