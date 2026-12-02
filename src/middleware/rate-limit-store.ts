/* Сховище лічильників express-rate-limit у PostgreSQL (таблиця RateLimitCounter).
   Навіщо: вбудований MemoryStore живе в пам'яті процесу — після перезапуску сервера (Render засинає
   й прокидається) ліміти обнулювались, і підбір пароля можна було продовжити «з нуля».
   Тут лічильник спільний для всіх екземплярів застосунку, що дивляться в ту саму базу.

   Інтерфейс Store — з node_modules/express-rate-limit (v8): init, get, increment, decrement, resetKey, resetAll.

   Якщо база недоступна, методи кидають помилку (зокрема за таймаутом), а лімітери в app.ts
   увімкнені з passOnStoreError: true — запит пропускається без ліміту (fail-open). */

import type { PrismaClient } from '@prisma/client';
import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { withTimeout } from './idempotency.js';

export interface PostgresRateLimitStoreOptions {
  prisma: PrismaClient;
  /** Унікальний для кожного лімітера префікс ключа, наприклад 'login:' */
  prefix: string;
  /** Скільки чекати на базу, перш ніж здатися (і пропустити запит без ліміту) */
  timeoutMs?: number;
  /** Як часто прибирати прострочені лічильники (при запиті, без окремого крона) */
  sweepEveryMs?: number;
  now?: () => number;
}

// Прибирання спільне для всіх лімітерів одного клієнта бази: не треба вісім DELETE замість одного
const lastSweepByClient = new WeakMap<PrismaClient, number>();

interface CounterRow {
  hits: number;
  resetAt: Date;
}

export class PostgresRateLimitStore implements Store {
  /** Ключі спільні між екземплярами — так express-rate-limit розуміє, що це не MemoryStore */
  localKeys = false;
  prefix: string;
  private windowMs = 60 * 1000;
  private readonly prisma: PrismaClient;
  private readonly timeoutMs: number;
  private readonly sweepEveryMs: number;
  private readonly now: () => number;

  constructor({ prisma, prefix, timeoutMs = 2000, sweepEveryMs = 10 * 60 * 1000, now = Date.now }: PostgresRateLimitStoreOptions) {
    this.prisma = prisma;
    this.prefix = prefix;
    this.timeoutMs = timeoutMs;
    this.sweepEveryMs = sweepEveryMs;
    this.now = now;
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  private key(key: string) {
    return this.prefix + key;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const row = await withTimeout(this.prisma.rateLimitCounter.findUnique({ where: { key: this.key(key) } }), this.timeoutMs);
    if (!row || row.resetAt.getTime() <= this.now()) return undefined;
    return { totalHits: row.hits, resetTime: row.resetAt };
  }

  /** Один атомарний запит: новий ключ → 1; вікно минуло → знову 1 з новим resetAt; інакше +1 */
  async increment(key: string): Promise<ClientRateLimitInfo> {
    this.sweepIfDue();
    const now = new Date(this.now());
    const resetAt = new Date(now.getTime() + this.windowMs);
    const rows = await withTimeout(
      this.prisma.$queryRaw<CounterRow[]>`
        INSERT INTO "RateLimitCounter" ("key", "hits", "resetAt")
        VALUES (${this.key(key)}, 1, ${resetAt})
        ON CONFLICT ("key") DO UPDATE SET
          "hits" = CASE WHEN "RateLimitCounter"."resetAt" <= ${now} THEN 1 ELSE "RateLimitCounter"."hits" + 1 END,
          "resetAt" = CASE WHEN "RateLimitCounter"."resetAt" <= ${now} THEN EXCLUDED."resetAt" ELSE "RateLimitCounter"."resetAt" END
        RETURNING "hits", "resetAt"`,
      this.timeoutMs
    );
    const row = rows[0]!; // INSERT … ON CONFLICT DO UPDATE … RETURNING завжди повертає рядок
    return { totalHits: row.hits, resetTime: row.resetAt };
  }

  /** skipSuccessfulRequests: успішний запит «повертає» свою спробу. Лише в поточному вікні й не нижче нуля. */
  async decrement(key: string): Promise<void> {
    await withTimeout(
      this.prisma.$executeRaw`
        UPDATE "RateLimitCounter" SET "hits" = GREATEST("hits" - 1, 0)
        WHERE "key" = ${this.key(key)} AND "resetAt" > ${new Date(this.now())}`,
      this.timeoutMs
    );
  }

  async resetKey(key: string): Promise<void> {
    await withTimeout(this.prisma.rateLimitCounter.deleteMany({ where: { key: this.key(key) } }), this.timeoutMs);
  }

  async resetAll(): Promise<void> {
    await withTimeout(this.prisma.rateLimitCounter.deleteMany({ where: { key: { startsWith: this.prefix } } }), this.timeoutMs);
  }

  private sweepIfDue() {
    const time = this.now();
    if (time - (lastSweepByClient.get(this.prisma) ?? -Infinity) < this.sweepEveryMs) return;
    lastSweepByClient.set(this.prisma, time);
    // Не чекаємо й не падаємо: прибирання — не частина запиту
    withTimeout(this.prisma.rateLimitCounter.deleteMany({ where: { resetAt: { lte: new Date(time) } } }), this.timeoutMs).catch((error) =>
      console.error('Rate limit: не вдалося прибрати прострочені лічильники', error)
    );
  }
}
