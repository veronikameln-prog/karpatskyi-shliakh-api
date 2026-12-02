/* Сховище Idempotency-Key у PostgreSQL (таблиця IdempotencyRecord): відповіді переживають
   перезапуск сервера, а гонку двох однакових запитів розв'язує первинний ключ scope —
   INSERT … ON CONFLICT атомарний, тож «зайняти» ключ може лише один запит. */

import { Prisma, type PrismaClient } from '@prisma/client';
import type { ClaimResult, IdempotencyStore } from './idempotency.js';

export function postgresIdempotencyStore(prisma: PrismaClient): IdempotencyStore {
  return {
    async claim({ scope, fingerprint, owner, now, expiresAt, staleBefore }) {
      // Вставляємо новий запис; наявний перезаписуємо лише якщо він прострочений або покинутий
      const claimed = await prisma.$queryRaw<{ owner: string }[]>`
        INSERT INTO "IdempotencyRecord" ("scope", "fingerprint", "owner", "lockedAt", "expiresAt")
        VALUES (${scope}, ${fingerprint}, ${owner}, ${now}, ${expiresAt})
        ON CONFLICT ("scope") DO UPDATE SET
          "fingerprint" = EXCLUDED."fingerprint",
          "owner" = EXCLUDED."owner",
          "lockedAt" = EXCLUDED."lockedAt",
          "expiresAt" = EXCLUDED."expiresAt",
          "status" = NULL,
          "body" = NULL,
          "location" = NULL
        WHERE "IdempotencyRecord"."expiresAt" <= ${now}
           OR ("IdempotencyRecord"."status" IS NULL AND "IdempotencyRecord"."lockedAt" <= ${staleBefore})
        RETURNING "owner"`;
      if (claimed.length > 0) return { state: 'claimed' };

      const record = await prisma.idempotencyRecord.findUnique({ where: { scope } });
      if (!record) return undefined;
      if (record.status === null) return { state: 'running', fingerprint: record.fingerprint };
      const result: ClaimResult = {
        state: 'done',
        fingerprint: record.fingerprint,
        response: { status: record.status, body: record.body, ...(record.location ? { location: record.location } : {}) }
      };
      return result;
    },

    async complete(scope, owner, { status, body, location }) {
      await prisma.idempotencyRecord.updateMany({
        where: { scope, owner },
        data: { status, body: body === undefined || body === null ? Prisma.JsonNull : (body as Prisma.InputJsonValue), location: location ?? null }
      });
    },

    async release(scope, owner) {
      await prisma.idempotencyRecord.deleteMany({ where: { scope, owner, status: null } });
    },

    async sweep(now) {
      const { count } = await prisma.idempotencyRecord.deleteMany({ where: { expiresAt: { lte: now } } });
      return count;
    }
  };
}
