/* Сповіщення про нові відгуки, заявки й повідомлення. Сервіси залежать лише від інтерфейсу Notifier,
   тож у тестах підставляється «фальшивий» нотифікатор, а без токена — тихий. */

export interface Notifier {
  notify(html: string): Promise<void>;
}

/** Нічого не надсилає — коли Telegram не налаштовано (локальна розробка, тести) */
export const silentNotifier: Notifier = { notify: async () => {} };

export interface TelegramOptions {
  token: string;
  chatId: string;
  /** Можна підмінити в тестах */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Надсилає повідомлення через Telegram Bot API (sendMessage, HTML-розмітка) */
export function telegramNotifier({ token, chatId, fetchImpl = fetch, timeoutMs = 5000 }: TelegramOptions): Notifier {
  return {
    async notify(html) {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) {
        // Токен у текст помилки не потрапляє — лише статус і опис від Telegram
        const body = (await response.json().catch(() => null)) as { description?: string } | null;
        throw new Error(`Telegram відповів ${response.status}: ${body?.description ?? 'без опису'}`);
      }
    }
  };
}

/** Надсилає у фоні: збій Telegram не повинен зламати збереження заявки — лише записується в лог */
export function notifyInBackground(notifier: Notifier, html: string, log: { error: (obj: object, msg: string) => void }) {
  notifier.notify(html).catch((err: unknown) => log.error({ err }, 'Не вдалося надіслати сповіщення'));
}
