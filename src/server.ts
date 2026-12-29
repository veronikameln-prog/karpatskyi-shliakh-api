/* Точка входу: читає налаштування, підключається до бази й запускає HTTP-сервер.
   На SIGTERM/SIGINT (зупинка контейнера, Ctrl+C) коректно закриває з'єднання. */

import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { resendMailer } from './notify/mailer.js';
import { loadConfig } from './config.js';
import { silentNotifier, telegramNotifier } from './notify/notifier.js';

const config = loadConfig();
const prisma = new PrismaClient();
const notifier =
  config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_CHAT_ID
    ? telegramNotifier({ token: config.TELEGRAM_BOT_TOKEN, chatId: config.TELEGRAM_CHAT_ID })
    : silentNotifier;

const app = createApp({
  prisma,
  corsOrigins: config.CORS_ORIGINS,
  trustProxy: config.TRUST_PROXY,
  logging: config.NODE_ENV !== 'test',
  notifier,
  admin: config.ADMIN_PASSWORD && config.ADMIN_TOKEN_SECRET ? { password: config.ADMIN_PASSWORD, secret: config.ADMIN_TOKEN_SECRET } : undefined,
  adminDemo: config.ADMIN_DEMO,
  // Idempotency-Key і ліміти запитів — у PostgreSQL, щоб пережити перезапуск (Render засинає)
  storage: 'database',
  // Той самий кореневий секрет; ключ для токенів користувачів виводиться з нього окремо
  accounts: config.ADMIN_TOKEN_SECRET ? { secret: config.ADMIN_TOKEN_SECRET } : undefined,
  passwordReset:
    config.EMAIL_API_KEY && config.EMAIL_FROM && config.SITE_URL
      ? { mailer: resendMailer({ apiKey: config.EMAIL_API_KEY, from: config.EMAIL_FROM }), siteUrl: config.SITE_URL }
      : undefined
});

const server = app.listen(config.PORT, (error) => {
  if (error) throw error; // порт зайнято: інакше сервер написав би, що працює
  console.log(`Карпатський шлях API: http://localhost:${config.PORT}/api/health`);
  console.log(notifier === silentNotifier ? 'Telegram: не налаштовано (сповіщення вимкнені)' : 'Telegram: сповіщення увімкнені');
  console.log(config.ADMIN_PASSWORD ? 'Адмінка: увімкнена' : 'Адмінка: не налаштована (/api/admin вимкнено)');
  console.log(config.ADMIN_TOKEN_SECRET ? 'Акаунти: увімкнені' : 'Акаунти: вимкнені (немає ADMIN_TOKEN_SECRET)');
  console.log(config.EMAIL_API_KEY ? 'Відновлення пароля: листи через Resend' : 'Відновлення пароля: вимкнене (немає EMAIL_API_KEY, EMAIL_FROM, SITE_URL)');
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
