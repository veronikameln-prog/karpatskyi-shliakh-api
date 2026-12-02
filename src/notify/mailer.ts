/* Листи користувачам (поки що — лише відновлення пароля). Сервіси залежать від інтерфейсу Mailer,
   тож у тестах підставляється фальшивий відправник, що складає листи в масив, а на сервері — Resend. */

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

/** Для тестів: нічого не надсилає, лише запам'ятовує листи */
export function memoryMailer(): Mailer & { sent: Email[] } {
  const sent: Email[] = [];
  return {
    sent,
    async send(email) {
      sent.push(email);
    }
  };
}

export interface ResendOptions {
  apiKey: string;
  /** Відправник: email або «Ім'я <email>» на підтвердженому в Resend домені */
  from: string;
  /** Можна підмінити в тестах */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Надсилає лист через REST API Resend (POST /emails), без SDK */
export function resendMailer({ apiKey, from, fetchImpl = fetch, timeoutMs = 10_000 }: ResendOptions): Mailer {
  return {
    async send({ to, subject, text, html }) {
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text, html }),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) {
        // Ключ у текст помилки не потрапляє — лише статус і пояснення від Resend
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(`Resend відповів ${response.status}: ${body?.message ?? 'без опису'}`);
      }
    }
  };
}

/** Надсилає у фоні: відповідь на запит не чекає пошти (і не видає час, чи був такий акаунт), збій лише пишеться в лог */
export function sendInBackground(mailer: Mailer, email: Email, log: { error: (obj: object, msg: string) => void }) {
  mailer.send(email).catch((err: unknown) => log.error({ err }, 'Не вдалося надіслати лист'));
}
