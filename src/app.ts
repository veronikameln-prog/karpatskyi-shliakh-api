/* Збирає Express-застосунок із залежностей. Окремо від server.ts, щоб тести могли
   створити застосунок зі своєю базою, не запускаючи справжній сервер. */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { PrismaClient } from '@prisma/client';
import { apiRouter } from './routes.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export interface AppOptions {
  prisma: PrismaClient;
  corsOrigins: string[];
  trustProxy?: number;
  logging?: boolean;
}

export function createApp({ prisma, corsOrigins, trustProxy = 0, logging = true }: AppOptions) {
  const app = express();

  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');

  if (logging) app.use(pinoHttp({ redact: ['req.headers.cookie', 'req.headers.authorization'] }));
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type'] }));
  app.use(express.json({ limit: '20kb' }));

  app.use('/api', apiRouter({ prisma }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
