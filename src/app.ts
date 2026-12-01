/* Збирає Express-застосунок із залежностей. Окремо від server.ts, щоб тести могли
   створити застосунок зі своєю базою, не запускаючи справжній сервер. */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { rateLimit } from 'express-rate-limit';
import type { PrismaClient } from '@prisma/client';
import { apiRouter } from './routes.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export interface AppOptions {
  prisma: PrismaClient;
  corsOrigins: string[];
  trustProxy?: number;
  logging?: boolean;
  /** Скільки заявок і повідомлень дозволено з однієї IP за 15 хвилин */
  writeLimit?: number;
  /** Скільки розрахунків конструктора дозволено з однієї IP за хвилину */
  quoteLimit?: number;
}

const tooMany = (message: string) => ({ error: { code: 'TOO_MANY_REQUESTS', message } });

export function createApp({ prisma, corsOrigins, trustProxy = 0, logging = true, writeLimit = 10, quoteLimit = 120 }: AppOptions) {
  const app = express();

  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');

  if (logging) app.use(pinoHttp({ redact: ['req.headers.cookie', 'req.headers.authorization'] }));
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Idempotency-Key'] }));
  app.use(express.json({ limit: '20kb' }));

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

  app.use('/api', apiRouter({ prisma, quoteLimiter, writeLimiter }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
