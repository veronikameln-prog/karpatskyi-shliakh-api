/* Токени користувачів сайту: «payload.підпис» (HMAC-SHA256), як в адмінці, але з окремим ключем.
   Ключ виводиться з ADMIN_TOKEN_SECRET (HMAC з міткою), тож нової змінної середовища не потрібно,
   а токен користувача ніколи не підійде до адмінки і навпаки.
   Без бази сесій: сервер перевіряє підпис і термін дії, а потім — що користувач досі існує
   і що пароль не змінювали після видачі токена (поле pv — «версія пароля»). */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from '../http-error.js';

export interface UserAuthOptions {
  /** Кореневий секрет (ADMIN_TOKEN_SECRET) */
  secret: string;
  /** Скільки живе вхід; за замовчуванням 30 днів — щоб не вводити пароль щоразу */
  ttlMs?: number;
  now?: () => Date;
  /**
   * Чи токен ще актуальний: користувач існує і пароль той самий, що при видачі.
   * Так зміна пароля чи видалення акаунта одразу виходить з акаунта на всіх пристроях.
   */
  isCurrent?: (userId: number, passwordVersion: string) => Promise<boolean>;
}

export interface TokenClaims {
  userId: number;
  passwordVersion: string;
}

export interface UserAuth {
  issueToken(userId: number, passwordHash: string): { token: string; expiresAt: Date };
  /**
   * id користувача з дійсного й актуального токена або null — для необов'язкового входу.
   * Перевіряє базу так само, як requireUser: токен видаленого чи заблокованого акаунта дає null.
   */
  userIdOf(token: string): Promise<number | null>;
  /** Middleware: пропускає лише з дійсним і актуальним токеном; id кладе в res.locals.userId */
  requireUser: RequestHandler;
}

export const signInRequired = (message = 'Увійди в акаунт.') => new HttpError(401, 'UNAUTHORIZED', message);
const sessionEnded = () => signInRequired('Сесія завершилась — увійди ще раз.');

/** Коротка «версія пароля»: змінюється разом із хешем, але сам хеш у токен не потрапляє */
export const passwordVersion = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 12);

export function createUserAuth({ secret, ttlMs = 30 * 24 * 60 * 60 * 1000, now = () => new Date(), isCurrent }: UserAuthOptions): UserAuth {
  const key = createHmac('sha256', secret).update('karpatskyi-shliakh:user-tokens').digest();
  const sign = (payload: string) => createHmac('sha256', key).update(payload).digest('base64url');

  function claimsOf(token: string): TokenClaims | null {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    try {
      const { sub, uid, exp, pv } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (sub !== 'user' || !Number.isInteger(uid) || typeof exp !== 'number' || exp <= now().getTime() || typeof pv !== 'string') return null;
      return { userId: uid as number, passwordVersion: pv };
    } catch {
      return null;
    }
  }

  return {
    issueToken(userId, passwordHash) {
      const expiresAt = new Date(now().getTime() + ttlMs);
      const payload = Buffer.from(JSON.stringify({ sub: 'user', uid: userId, exp: expiresAt.getTime(), pv: passwordVersion(passwordHash) })).toString(
        'base64url'
      );
      return { token: `${payload}.${sign(payload)}`, expiresAt };
    },

    async userIdOf(token) {
      const claims = claimsOf(token);
      if (claims === null) return null;
      if (isCurrent && !(await isCurrent(claims.userId, claims.passwordVersion))) return null;
      return claims.userId;
    },

    async requireUser(req, res, next) {
      const [scheme, token] = (req.headers.authorization ?? '').split(' ');
      if (scheme !== 'Bearer' || !token) return next(signInRequired());
      const claims = claimsOf(token);
      if (claims === null) return next(sessionEnded());
      try {
        if (isCurrent && !(await isCurrent(claims.userId, claims.passwordVersion))) return next(sessionEnded());
      } catch (error) {
        return next(error);
      }
      res.locals.userId = claims.userId;
      next();
    }
  };
}
