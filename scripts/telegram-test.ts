/* Надсилає пробне сповіщення з налаштувань у .env: npm run telegram:test */

import { loadConfig } from '../src/config.js';
import { telegramNotifier } from '../src/notify/notifier.js';

const config = loadConfig();
if (!config.TELEGRAM_BOT_TOKEN || !config.TELEGRAM_CHAT_ID) {
  console.error('Додай TELEGRAM_BOT_TOKEN і TELEGRAM_CHAT_ID у файл .env.');
  process.exit(1);
}

await telegramNotifier({ token: config.TELEGRAM_BOT_TOKEN, chatId: config.TELEGRAM_CHAT_ID }).notify(
  '✅ <b>Карпатський шлях API</b>\nСповіщення працюють — сюди приходитимуть нові відгуки, заявки й повідомлення з сайту.'
);
console.log('Готово: перевір Telegram.');
