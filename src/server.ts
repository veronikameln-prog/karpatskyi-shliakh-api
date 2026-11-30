/* Точка входу: читає налаштування, підключається до бази й запускає HTTP-сервер.
   На SIGTERM/SIGINT (зупинка контейнера, Ctrl+C) коректно закриває з'єднання. */

import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const prisma = new PrismaClient();

const app = createApp({
  prisma,
  corsOrigins: config.CORS_ORIGINS,
  trustProxy: config.TRUST_PROXY,
  logging: config.NODE_ENV !== 'test'
});

const server = app.listen(config.PORT, () => {
  console.log(`Карпатський шлях API: http://localhost:${config.PORT}/api/health`);
});

async function shutdown(signal: string) {
  console.log(`${signal}: зупиняю сервер…`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
