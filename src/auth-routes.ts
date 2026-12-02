/* Акаунти користувачів: /api/auth/…
   register, login і відновлення пароля відкриті (з лімітами), me — лише з токеном у заголовку Authorization: Bearer <токен>. */

import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { UserAuth } from './auth/user-auth.js';
import { HttpError } from './http-error.js';
import { sendInBackground, type Mailer } from './notify/mailer.js';
import { LoginBody, PasswordResetConfirmBody, PasswordResetRequestBody, RegisterBody } from './schemas/auth.js';
import { login, me, register } from './services/auth.js';
import { confirmPasswordReset, createPasswordReset } from './services/password-reset.js';

export const RESET_SENT = 'Якщо акаунт з таким email є, ми надіслали лист із посиланням для нового пароля. Посилання діє 1 годину.';

export interface PasswordResetDeps {
  mailer: Mailer;
  /** Адреса сайту для посилання в листі, без / у кінці */
  siteUrl: string;
  /** Скільки листів можна попросити з однієї IP */
  requestLimiter: RequestHandler;
  /** Скільки невдалих спроб нового пароля дозволено з однієї IP */
  confirmLimiter: RequestHandler;
}

export interface AuthRouteDeps {
  prisma: PrismaClient;
  auth: UserAuth;
  /** Скільки акаунтів можна створити з однієї IP */
  registerLimiter: RequestHandler;
  /** Скільки невдалих входів дозволено з однієї IP */
  loginLimiter: RequestHandler;
  /** Відновлення пароля через email; без нього — 503 */
  passwordReset?: PasswordResetDeps;
  now?: () => Date;
}

export function authRouter({ prisma, auth, registerLimiter, loginLimiter, passwordReset, now = () => new Date() }: AuthRouteDeps): Router {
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

  // «Забули пароль?» — без налаштованої пошти обидві адреси відповідають 503
  if (passwordReset) {
    const { mailer, siteUrl, requestLimiter, confirmLimiter } = passwordReset;
    router.post('/password-reset', requestLimiter, async (req, res) => {
      const email = await createPasswordReset(prisma, PasswordResetRequestBody.parse(req.body), { siteUrl, now: now() });
      if (email) sendInBackground(mailer, email, req.log ?? console);
      // Та сама відповідь, є такий акаунт чи ні
      res.status(202).json({ message: RESET_SENT });
    });
    router.post('/password-reset/confirm', confirmLimiter, async (req, res) => {
      res.json(await confirmPasswordReset(prisma, auth, PasswordResetConfirmBody.parse(req.body), now()));
    });
  } else {
    router.post(['/password-reset', '/password-reset/confirm'], (_req, _res, next) =>
      next(new HttpError(503, 'PASSWORD_RESET_DISABLED', 'Відновлення пароля через email тимчасово недоступне. Спробуй пізніше.'))
    );
  }

  return router;
}
