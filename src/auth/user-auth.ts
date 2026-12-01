/* Токени користувачів сайту: «payload.підпис» (HMAC-SHA256), як в адмінці, але з окремим ключем.
   Ключ виводиться з ADMIN_TOKEN_SECRET (HMAC з міткою), тож нової змінної середовища не потрібно,
   а токен користувача ніколи не підійде до адмінки і навпаки.
   Без бази сесій: сервер перевіряє підпис і термін дії, а потім — що користувач досі існує. */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from '../http-error.js';

export interface UserAuthOptions {
  /** Кореневий секрет (ADMIN_TOKEN_SECRET) */
  secret: string;
  /** Скільки живе вхід; за замовчуванням 30 днів — щоб не вводити пароль щоразу */
  ttlMs?: number;
  now?: () => Date;
}

export interface UserAuth {
  issueToken(userId: number): { token: string; expiresAt: Date };
  /** id користувача з дійсного токена або null */
  userIdOf(token: string): number | null;
  /** Middleware: пропускає лише з дійсним токеном; id кладе в res.locals.userId */
  requireUser: RequestHandler;
}

export const signInRequired = (message = 'Увійди в акаунт.') => new HttpError(401, 'UNAUTHORIZED', message);

export function createUserAuth({ secret, ttlMs = 30 * 24 * 60 * 60 * 1000, now = () => new Date() }: UserAuthOptions): UserAuth {
  const key = createHmac('sha256', secret).update('karpatskyi-shliakh:user-tokens').digest();
  const sign = (payload: string) => createHmac('sha256', key).update(payload).digest('base64url');

  function userIdOf(token: string): number | null {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    try {
      const { sub, uid, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (sub !== 'user' || !Number.isInteger(uid) || typeof exp !== 'number' || exp <= now().getTime()) return null;
      return uid as number;
    } catch {
      return null;
    }
  }

  return {
    issueToken(userId) {
      const expiresAt = new Date(now().getTime() + ttlMs);
      const payload = Buffer.from(JSON.stringify({ sub: 'user', uid: userId, exp: expiresAt.getTime() })).toString('base64url');
      return { token: `${payload}.${sign(payload)}`, expiresAt };
    },

    userIdOf,

    requireUser(req, res, next) {
      const [scheme, token] = (req.headers.authorization ?? '').split(' ');
      if (scheme !== 'Bearer' || !token) return next(signInRequired());
      const userId = userIdOf(token);
      if (userId === null) return next(signInRequired('Сесія завершилась — увійди ще раз.'));
      res.locals.userId = userId;
      next();
    }
  };
}
