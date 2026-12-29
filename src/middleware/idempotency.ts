/* Захист від дублів: заголовок Idempotency-Key на POST.
   Сайт генерує ключ для кожної відправки форми. Якщо той самий запит прийде вдруге (подвійне натискання,
   повтор після обриву мережі, «прокидання» сервера на Render), сервер не створює ще одну заявку чи відгук,
   а повертає збережену першу відповідь із заголовком Idempotent-Replayed: true.

   Де зберігати відповіді, вирішує IdempotencyStore:
   - memoryIdempotencyStore — у пам'яті процесу (тести, локальні експерименти);
   - postgresIdempotencyStore (idempotency-store.ts) — у PostgreSQL, переживає перезапуск сервера.

   Два однакові запити одночасно: перший «займає» ключ (запис зі статусом «виконується»), другий
   чекає (опитує сховище) до waitMs і отримує ту саму відповідь. Якщо перший так і не завершився —
   409 IDEMPOTENCY_REQUEST_IN_PROGRESS. Запис «виконується», старший за lockMs (сервер упав посеред
   запиту), можна зайняти заново. */

import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Request, RequestHandler } from 'express';
import { HttpError } from '../http-error.js';

const KEY_FORMAT = /^[A-Za-z0-9_-]{8,100}$/;

export interface StoredResponse {
  status: number;
  body: unknown;
  location?: string;
}

export interface ClaimInput {
  scope: string;
  fingerprint: string;
  /** Випадковий токен цього запиту: завершити чи звільнити ключ може лише власник */
  owner: string;
  now: Date;
  expiresAt: Date;
  /** Незавершений запис, зайнятий раніше за цю мить, вважається покинутим */
  staleBefore: Date;
}

export type ClaimResult =
  | { state: 'claimed' }
  | { state: 'running'; fingerprint: string }
  | { state: 'done'; fingerprint: string; response: StoredResponse };

export interface IdempotencyStore {
  /** Атомарно займає ключ (якщо вільний, прострочений чи покинутий) або повертає наявний запис.
      undefined — запис щойно зник (його звільнили), варто спробувати ще раз. */
  claim(input: ClaimInput): Promise<ClaimResult | undefined>;
  /** Зберігає відповідь; спрацьовує, лише якщо ключ досі належить owner */
  complete(scope: string, owner: string, response: StoredResponse): Promise<void>;
  /** Звільняє ключ (5xx, 429), щоб повтор мав шанс пройти */
  release(scope: string, owner: string): Promise<void>;
  /** Видаляє прострочені записи; повертає їх кількість */
  sweep(now: Date): Promise<number>;
}

interface MemoryRecord {
  fingerprint: string;
  owner: string;
  lockedAt: number;
  expiresAt: number;
  response?: StoredResponse;
}

/** Сховище в пам'яті процесу: забувається після перезапуску. Найстаріші ключі витісняються після maxEntries. */
export function memoryIdempotencyStore({ maxEntries = 5000 }: { maxEntries?: number } = {}): IdempotencyStore {
  const records = new Map<string, MemoryRecord>();
  return {
    async claim({ scope, fingerprint, owner, now, expiresAt, staleBefore }) {
      const existing = records.get(scope);
      const free =
        !existing || existing.expiresAt <= now.getTime() || (!existing.response && existing.lockedAt <= staleBefore.getTime());
      if (!free) {
        return existing.response
          ? { state: 'done', fingerprint: existing.fingerprint, response: existing.response }
          : { state: 'running', fingerprint: existing.fingerprint };
      }
      records.delete(scope);
      // Map зберігає порядок вставки — перші ключі найстаріші
      while (records.size >= maxEntries) records.delete(records.keys().next().value!);
      records.set(scope, { fingerprint, owner, lockedAt: now.getTime(), expiresAt: expiresAt.getTime() });
      return { state: 'claimed' };
    },
    async complete(scope, owner, response) {
      const record = records.get(scope);
      if (record?.owner === owner) record.response = response;
    },
    async release(scope, owner) {
      if (records.get(scope)?.owner === owner) records.delete(scope);
    },
    async sweep(now) {
      let removed = 0;
      for (const [scope, record] of records) {
        if (record.expiresAt <= now.getTime()) {
          records.delete(scope);
          removed++;
        }
      }
      return removed;
    }
  };
}

export interface IdempotencyOptions {
  store?: IdempotencyStore;
  /** Скільки пам'ятати відповідь; за замовчуванням 24 години */
  ttlMs?: number;
  /** Через скільки незавершений запит вважається покинутим (сервер упав); за замовчуванням 30 секунд */
  lockMs?: number;
  /** Скільки повтор чекає на перший запит, перш ніж відповісти 409; за замовчуванням 10 секунд */
  waitMs?: number;
  /** Як часто повтор перевіряє, чи перший запит завершився */
  pollMs?: number;
  /** Як часто прибирати прострочені записи (при запиті, без окремого крона); за замовчуванням 10 хвилин */
  sweepEveryMs?: number;
  /** Скільки чекати на сховище, перш ніж пропустити запит без захисту */
  storeTimeoutMs?: number;
  now?: () => number;
  /** Куди писати збої сховища */
  onStoreError?: (error: unknown) => void;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url');

/** Обриває очікування на сховище: зависла база не має тримати запит */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Сховище не відповіло за ${ms} мс`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function idempotency({
  store = memoryIdempotencyStore(),
  ttlMs = 24 * 60 * 60 * 1000,
  lockMs = 30 * 1000,
  waitMs = 10 * 1000,
  pollMs = 50,
  sweepEveryMs = 10 * 60 * 1000,
  storeTimeoutMs = 3000,
  now = Date.now,
  onStoreError = (error) => console.error('Idempotency: збій сховища', error)
}: IdempotencyOptions = {}): RequestHandler {
  let lastSweep = -Infinity;

  function sweepIfDue() {
    const time = now();
    if (time - lastSweep < sweepEveryMs) return;
    lastSweep = time;
    // Не чекаємо: прибирання не має затримувати запит
    withTimeout(store.sweep(new Date(time)), storeTimeoutMs).catch(onStoreError);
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
    const owner = randomUUID();
    // Очікування рахуємо за справжнім годинником: тестовий now() може стояти на місці
    const waitUntil = Date.now() + waitMs;

    sweepIfDue();
    try {
      for (;;) {
        const time = now();
        const result = await withTimeout(
          store.claim({ scope, fingerprint, owner, now: new Date(time), expiresAt: new Date(time + ttlMs), staleBefore: new Date(time - lockMs) }),
          storeTimeoutMs
        );
        if (result?.state === 'claimed') break;
        if (result && result.fingerprint !== fingerprint) {
          return next(new HttpError(422, 'IDEMPOTENCY_KEY_REUSED', 'Цей Idempotency-Key уже використано для іншого запиту.'));
        }
        if (result?.state === 'done') {
          const { status, body, location } = result.response;
          res.set('Idempotent-Replayed', 'true');
          if (location) res.location(location);
          return res.status(status).json(body);
        }
        if (Date.now() >= waitUntil) {
          return next(new HttpError(409, 'IDEMPOTENCY_REQUEST_IN_PROGRESS', 'Такий самий запит ще виконується. Спробуй за кілька секунд.'));
        }
        // 'running' — чекаємо на перший запит; undefined — запис щойно звільнили, пробуємо одразу
        if (result) await sleep(pollMs);
      }
    } catch (error) {
      // База недоступна: краще прийняти запит без захисту від дублів, ніж не прийняти взагалі
      // (якщо база справді лежить, сам обробник відповість помилкою)
      onStoreError(error);
      return next();
    }

    // Запам'ятовуємо тіло відповіді, щоб повторити його без нового запису в базу
    let response: StoredResponse | undefined;
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      const location = res.get('Location');
      response = { status: res.statusCode, body, ...(location ? { location } : {}) };
      return json(body);
    };

    res.on('close', () => {
      // Запам'ятовуємо лише успіх. Помилка нічого не створила, тож повтор (людина звільнила місце, минув ліміт,
      // сервер ожив) має виконатися наново, а не дістати стару відмову.
      // Обірване з'єднання з готовою відповіддю запам'ятовуємо — саме тоді повтор і прийде.
      const keep = response !== undefined && response.status < 400;
      const done = keep ? store.complete(scope, owner, response!) : store.release(scope, owner);
      withTimeout(done, storeTimeoutMs).catch(onStoreError);
    });

    next();
  };
}
