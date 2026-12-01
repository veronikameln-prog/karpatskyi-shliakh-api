/* Захист від дублів: заголовок Idempotency-Key на POST.
   Сайт генерує ключ для кожної відправки форми. Якщо той самий запит прийде вдруге (подвійне натискання,
   повтор після обриву мережі, «прокидання» сервера на Render), сервер не створює ще одну заявку чи відгук,
   а повертає збережену першу відповідь із заголовком Idempotent-Replayed: true.

   Сховище — у пам'яті процесу: на Render працює один екземпляр, а ключ потрібен лише кілька хвилин.
   Після перезапуску сервера ключі забуваються — це прийнятно для захисту від подвійного натискання. */

import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { HttpError } from '../http-error.js';

const KEY_FORMAT = /^[A-Za-z0-9_-]{8,100}$/;

interface Entry {
  fingerprint: string;
  expiresAt: number;
  /** Поки перший запит виконується, повтори чекають на цей проміс */
  done: Promise<void>;
  response?: { status: number; body: unknown };
}

export interface IdempotencyOptions {
  /** Скільки пам'ятати відповідь; за замовчуванням 24 години */
  ttlMs?: number;
  /** Скільки ключів тримати щонайбільше (найстаріші витісняються) */
  maxEntries?: number;
  now?: () => number;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url');

export function idempotency({ ttlMs = 24 * 60 * 60 * 1000, maxEntries = 5000, now = Date.now }: IdempotencyOptions = {}): RequestHandler {
  const entries = new Map<string, Entry>();

  function prune() {
    const time = now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= time) entries.delete(key);
    }
    // Map зберігає порядок вставки — перші ключі найстаріші
    while (entries.size >= maxEntries) entries.delete(entries.keys().next().value!);
  }

  // Ключ діє в межах однієї адреси й одного входу: чужий ключ не відкриє чужу відповідь
  const scopeOf = (req: Request, key: string) => sha256([req.method, req.originalUrl, req.headers.authorization ?? '', key].join('\n'));

  return async (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (req.method !== 'POST' || key === undefined) return next();
    if (!KEY_FORMAT.test(key)) {
      return next(new HttpError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key — від 8 до 100 латинських літер, цифр, «-» або «_».'));
    }

    const scope = scopeOf(req, key);
    const fingerprint = sha256(JSON.stringify(req.body ?? null));
    const existing = entries.get(scope);

    if (existing && existing.expiresAt > now()) {
      if (existing.fingerprint !== fingerprint) {
        return next(new HttpError(422, 'IDEMPOTENCY_KEY_REUSED', 'Цей Idempotency-Key уже використано для іншого запиту.'));
      }
      await existing.done;
      // Перший запит завершився помилкою сервера — його відповідь не збережено, тож пробуємо ще раз
      if (existing.response) {
        res.set('Idempotent-Replayed', 'true');
        return res.status(existing.response.status).json(existing.response.body);
      }
    }

    prune();
    let finish!: () => void;
    const entry: Entry = { fingerprint, expiresAt: now() + ttlMs, done: new Promise((resolve) => (finish = resolve)) };
    entries.set(scope, entry);

    // Запам'ятовуємо тіло відповіді, щоб повторити його без нового запису в базу
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      entry.response = { status: res.statusCode, body };
      return json(body);
    };

    res.on('close', () => {
      // Збої сервера (5xx) і ліміти (429) не запам'ятовуємо: повтор має шанс пройти
      if (!entry.response || entry.response.status >= 500 || entry.response.status === 429) {
        entry.response = undefined;
        if (entries.get(scope) === entry) entries.delete(scope);
      }
      finish();
    });

    next();
  };
}
