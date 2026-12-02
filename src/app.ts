/* Збирає Express-застосунок із залежностей. Окремо від server.ts, щоб тести могли
   створити застосунок зі своєю базою, не запускаючи справжній сервер. */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { rateLimit } from 'express-rate-limit';
import type { PrismaClient } from '@prisma/client';
import { apiRouter } from './routes.js';
import { adminRouter } from './admin-routes.js';
import { createAdminAuth } from './auth/admin-auth.js';
import { authRouter } from './auth-routes.js';
import { createUserAuth, passwordVersion } from './auth/user-auth.js';
import { meRouter } from './me-routes.js';
import { HttpError } from './http-error.js';
import { silentNotifier, type Notifier } from './notify/notifier.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { idempotency } from './middleware/idempotency.js';

export interface AppOptions {
  prisma: PrismaClient;
  corsOrigins: string[];
  trustProxy?: number;
  logging?: boolean;
  /** Скільки заявок і повідомлень дозволено з однієї IP за 15 хвилин */
  writeLimit?: number;
  /** Скільки розрахунків конструктора дозволено з однієї IP за хвилину */
  quoteLimit?: number;
  /** Куди надсилати сповіщення; за замовчуванням нікуди */
  notifier?: Notifier;
  /** Адмінка: пароль і секрет підпису токенів. Без них /api/admin вимкнено. */
  admin?: { password: string; secret: string };
  /** Скільки невдалих спроб входу дозволено з однієї IP за 15 хвилин */
  loginLimit?: number;
  /** Демо-вхід в адмінку без пароля (лише перегляд, контакти знеособлено) */
  adminDemo?: boolean;
  /** Акаунти користувачів: кореневий секрет токенів (ADMIN_TOKEN_SECRET). Без нього /api/auth вимкнено. */
  accounts?: { secret: string };
  /** Скільки акаунтів можна створити з однієї IP за годину */
  registerLimit?: number;
  now?: () => Date;
}

const tooMany = (message: string) => ({ error: { code: 'TOO_MANY_REQUESTS', message } });

export function createApp({
  prisma,
  corsOrigins,
  trustProxy = 0,
  logging = true,
  writeLimit = 10,
  quoteLimit = 120,
  notifier = silentNotifier,
  admin,
  loginLimit = 5,
  adminDemo = true,
  accounts,
  registerLimit = 5,
  now = () => new Date()
}: AppOptions) {
  const app = express();

  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');

  if (logging) app.use(pinoHttp({ redact: ['req.headers.cookie', 'req.headers.authorization'] }));
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Idempotency-Key', 'Authorization'] }));
  app.use(express.json({ limit: '20kb' }));

  // Повтор того самого POST з тим самим Idempotency-Key повертає першу відповідь, а не створює дубль.
  // Вхід і адмінку не чіпаємо: там у відповідях токени, а дублів не буває.
  const replayDuplicates = idempotency({ now: () => now().getTime() });
  app.use((req, res, next) => (/^\/api\/(auth|admin|me\/password)(\/|$)/.test(req.path) ? next() : replayDuplicates(req, res, next)));

  const writeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: writeLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: tooMany('Забагато заявок. Спробуй за кілька хвилин.')
  });
  // Конструктор перераховує похід при кожній зміні параметрів, тож ліміт щедрий — лише від автоматичних запитів
  const quoteLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: quoteLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: tooMany('Забагато розрахунків. Зачекай хвилину.')
  });

  if (admin) {
    const loginLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: loginLimit,
      skipSuccessfulRequests: true, // рахуємо лише невдалі спроби — проти підбору пароля
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: tooMany('Забагато невдалих спроб входу. Спробуй через 15 хвилин.')
    });
    // Демо-вхід завжди успішний, тож рахуємо всі запити: не більше 30 демо-токенів з однієї IP за 15 хвилин
    const demoLimiter = adminDemo
      ? rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, message: tooMany('Забагато спроб. Спробуй за кілька хвилин.') })
      : undefined;
    app.use('/api/admin', adminRouter({ prisma, auth: createAdminAuth({ ...admin, now }), loginLimiter, demoLimiter }));
  } else {
    app.use('/api/admin', (_req, _res, next) => next(new HttpError(503, 'ADMIN_DISABLED', 'Адмінку не налаштовано на сервері.')));
  }

  // Токен дійсний, лише поки користувач існує, не заблокований і пароль не змінювали
  // (зміна пароля виходить з інших пристроїв, блокування — з усіх одразу)
  const isCurrent = async (userId: number, version: string) => {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, blockedAt: true } });
    return user !== null && user.blockedAt === null && passwordVersion(user.passwordHash) === version;
  };
  const userAuth = accounts ? createUserAuth({ secret: accounts.secret, now, isCurrent }) : undefined;
  if (userAuth) {
    const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: registerLimit, standardHeaders: 'draft-8', legacyHeaders: false, message: tooMany('Забагато реєстрацій. Спробуй за годину.') });
    // Як в адмінці: рахуємо лише невдалі входи, щоб не заважати людям, які просто часто заходять
    const accountLoginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false, message: tooMany('Забагато невдалих спроб входу. Спробуй через 15 хвилин.') });
    const saveLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, message: tooMany('Забагато збережень. Зачекай кілька хвилин.') });
    app.use('/api/auth', authRouter({ prisma, auth: userAuth, registerLimiter, loginLimiter: accountLoginLimiter }));
    // Зміна пароля й видалення акаунта теж перевіряють пароль — той самий ліміт невдалих спроб, що й вхід
    const passwordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false, message: tooMany('Забагато невдалих спроб. Спробуй через 15 хвилин.') });
    app.use('/api/me', meRouter({ prisma, auth: userAuth, saveLimiter, passwordLimiter, notifier }));
  } else {
    app.use(['/api/auth', '/api/me'], (_req, _res, next) => next(new HttpError(503, 'ACCOUNTS_DISABLED', 'Акаунти тимчасово недоступні.')));
  }

  app.use('/api', apiRouter({ prisma, quoteLimiter, writeLimiter, notifier, userIdOf: userAuth?.userIdOf }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
