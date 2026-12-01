/* Підказує TELEGRAM_CHAT_ID: показує чати, які нещодавно писали боту.
   Як користуватися: напиши своєму боту будь-що в Telegram, потім npm run telegram:chat-id.
   Токен береться з .env і нікуди не виводиться. */

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('Спершу додай TELEGRAM_BOT_TOKEN у файл .env (токен від @BotFather).');
  process.exit(1);
}

type Chat = { id: number; type: string; title?: string; username?: string; first_name?: string };
const response = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
const data = (await response.json()) as { ok: boolean; description?: string; result?: { message?: { chat: Chat } }[] };

if (!data.ok) {
  console.error(`Telegram відповів помилкою: ${data.description ?? response.status}. Перевір токен.`);
  process.exit(1);
}

const chats = new Map<number, Chat>();
for (const update of data.result ?? []) if (update.message) chats.set(update.message.chat.id, update.message.chat);

if (chats.size === 0) {
  console.log('Повідомлень поки немає. Відкрий свого бота в Telegram, натисни «Start» або напиши будь-що — і запусти команду ще раз.');
} else {
  console.log('Чати, що писали боту (встав потрібний id у TELEGRAM_CHAT_ID у .env):');
  for (const chat of chats.values()) {
    const name = chat.title ?? [chat.first_name, chat.username && `@${chat.username}`].filter(Boolean).join(' ');
    console.log(`  ${chat.id}  — ${name} (${chat.type})`);
  }
}
