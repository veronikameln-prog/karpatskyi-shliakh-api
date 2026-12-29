/* Збирає Express-застосунок із залежностей. Окремо від server.ts, щоб тести могли
   створити застосунок зі своєю базою, не запускаючи справжній сервер. */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { rateLimit, type Options as RateLimitOptions } from 'express-rate-limit';
import type { PrismaClient } from '@prisma/client';
import { apiRouter } from './routes.js';
import { adminRouter } from './admin-routes.js';
import { createAdminAuth } from './auth/admin-auth.js';
import { authRouter } from './auth-routes.js';
import { createUserAuth, passwordVersion } from './auth/user-auth.js';
import { meRouter } from './me-routes.js';
import { HttpError } from './http-error.js';
import { TRUSTED_PROXIES } from './trusted-proxies.js';
import { securityLog } from './middleware/security-log.js';
import { notifyInBackground, silentNotifier, type Notifier } from './notify/notifier.js';
import { adminLockoutMessage } from './notify/messages.js';
import type { Mailer } from './notify/mailer.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { idempotency } from './middleware/idempotency.js';
import { postgresIdempotencyStore } from './middleware/idempotency-store.js';
import { PostgresRateLimitStore } from './middleware/rate-limit-store.js';

export interface AppOptions {
  prisma: PrismaClient;
  corsOrigins: string[];
  /** Сервер за Render і Cloudflare: IP відвідувача — з X-Forwarded-For */
  trustProxy?: boolean;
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
  /** Де тримати Idempotency-Key і лічильники лімітів:
      'memory' (за замовчуванням; у тестах кожен застосунок починає з чистих лімітів) або
      'database' (сервер; переживає перезапуск і спільне для всіх екземплярів) */
  storage?: 'memory' | 'database';
  /** Відновлення пароля через email: відправник листів і адреса сайту для посилання. Без нього — 503. */
  passwordReset?: { mailer: Mailer; siteUrl: string };
  /** Скільки листів «Забули пароль?» можна попросити з однієї IP за годину */
  resetLimit?: number;
  now?: () => Date;
}

const tooMany = (message: string) => ({ error: { code: 'TOO_MANY_REQUESTS', message } });

export function createApp({
  prisma,
  corsOrigins,
  trustProxy = false,
  logging = true,
  writeLimit = 10,
  quoteLimit = 120,
  notifier = silentNotifier,
  admin,
  loginLimit = 5,
  adminDemo = true,
  accounts,
  registerLimit = 5,
  storage = 'memory',
  passwordReset,
  resetLimit = 5,
  now = () => new Date()
}: AppOptions) {
  const app = express();
  const durable = storage === 'database';

  // Усі лімітери однакові, крім вікна, ліміту й тексту. prefix відрізняє лічильники різних лімітерів у базі.
  // passOnStoreError: якщо база недоступна, запит пропускається без ліміту (fail-open) — краще тимчасово
  // без ліміту, ніж увесь API з помилкою 500. Збій пишеться в журнал.
  type LimiterOptions = Pick<RateLimitOptions, 'windowMs' | 'limit'> & Partial<Pick<RateLimitOptions, 'skipSuccessfulRequests' | 'handler'>>;
  const limiter = (prefix: string, options: LimiterOptions, message: string) =>
    rateLimit({
      ...options,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: tooMany(message),
      passOnStoreError: true,
      ...(durable ? { store: new PostgresRateLimitStore({ prisma, prefix }) } : {})
    });

  app.set('trust proxy', trustProxy ? TRUSTED_PROXIES : false);
  app.disable('x-powered-by');

  if (logging) app.use(pinoHttp({ redact: ['req.headers.cookie', 'req.headers.authorization'] }));
  app.use(securityLog);
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Idempotency-Key', 'Authorization'] }));
  // Postgres не приймає нульовий символ і відповів би помилкою 500 (у текстах форм його прибирає cleanText)
  app.use((req, _res, next) => next(req.url.includes('%00') ? new HttpError(400, 'BAD_REQUEST', 'Неправильний запит.') : undefined));
  app.use(express.json({ limit: '20kb' }));

  // Повтор того самого POST з тим самим Idempotency-Key повертає першу відповідь, а не створює дубль.
  // Вхід і адмінку не чіпаємо: там у відповідях токени, а дублів не буває.
  const replayDuplicates = idempotency({ now: () => now().getTime(), ...(durable ? { store: postgresIdempotencyStore(prisma) } : {}) });
  app.use((req, res, next) => (/^\/api\/(auth|admin|me\/password)(\/|$)/.test(req.path) ? next() : replayDuplicates(req, res, next)));

  const writeLimiter = limiter('write:', { windowMs: 15 * 60 * 1000, limit: writeLimit }, 'Забагато заявок. Спробуй за кілька хвилин.');
  // Конструктор перераховує похід при кожній зміні параметрів, тож ліміт щедрий — лише від автоматичних запитів
  const quoteLimiter = limiter('quote:', { windowMs: 60 * 1000, limit: quoteLimit }, 'Забагато розрахунків. Зачекай хвилину.');

  if (admin) {
    // skipSuccessfulRequests: рахуємо лише невдалі спроби — проти підбору пароля
    const loginMessage = 'Забагато невдалих спроб входу. Спробуй через 15 хвилин.';
    const loginLimiter = limiter(
      'admin-login:',
      {
        windowMs: 15 * 60 * 1000,
        limit: loginLimit,
        skipSuccessfulRequests: true,
        handler: (req, res) => {
          // Одне сповіщення на блокування, а не на кожен зайвий запит
          const { used, limit } = (req as unknown as { rateLimit: { used: number; limit: number } }).rateLimit;
          if (used === limit + 1) notifyInBackground(notifier, adminLockoutMessage(req.ip), req.log ?? console);
          res.status(429).json(tooMany(loginMessage));
        }
      },
      loginMessage
    );
    // Демо-вхід завжди успішний, тож рахуємо всі запити: не більше 30 демо-токенів з однієї IP за 15 хвилин
    const demoLimiter = adminDemo
      ? limiter('admin-demo:', { windowMs: 15 * 60 * 1000, limit: 30 }, 'Забагато спроб. Спробуй за кілька хвилин.')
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
    const registerLimiter = limiter('register:', { windowMs: 60 * 60 * 1000, limit: registerLimit }, 'Забагато реєстрацій. Спробуй за годину.');
    // Як в адмінці: рахуємо лише невдалі входи, щоб не заважати людям, які просто часто заходять
    const accountLoginLimiter = limiter('login:', { windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true }, 'Забагато невдалих спроб входу. Спробуй через 15 хвилин.');
    const saveLimiter = limiter('save:', { windowMs: 15 * 60 * 1000, limit: 60 }, 'Забагато збережень. Зачекай кілька хвилин.');
    // Листи «Забули пароль?» — не більше resetLimit з однієї IP за годину (кожен — справжній лист комусь у скриньку)
    const resetDeps = passwordReset && {
      ...passwordReset,
      requestLimiter: limiter('reset:', { windowMs: 60 * 60 * 1000, limit: resetLimit }, 'Забагато запитів на відновлення пароля. Спробуй за годину.'),
      confirmLimiter: limiter('reset-confirm:', { windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true }, 'Забагато невдалих спроб. Спробуй через 15 хвилин.')
    };
    app.use('/api/auth', authRouter({ prisma, auth: userAuth, registerLimiter, loginLimiter: accountLoginLimiter, passwordReset: resetDeps, now }));
    // Зміна пароля й видалення акаунта теж перевіряють пароль — той самий ліміт невдалих спроб, що й вхід
    const passwordLimiter = limiter('password:', { windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true }, 'Забагато невдалих спроб. Спробуй через 15 хвилин.');
    app.use('/api/me', meRouter({ prisma, auth: userAuth, saveLimiter, passwordLimiter, notifier }));
  } else {
    app.use(['/api/auth', '/api/me'], (_req, _res, next) => next(new HttpError(503, 'ACCOUNTS_DISABLED', 'Акаунти тимчасово недоступні.')));
  }

  app.use('/api', apiRouter({ prisma, quoteLimiter, writeLimiter, notifier, userIdOf: userAuth?.userIdOf }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
