/* Вхід в адмінку: один адміністратор, пароль — у змінній середовища ADMIN_PASSWORD.
   Після входу сервер видає токен «payload.підпис» (HMAC-SHA256, ключ — з ADMIN_TOKEN_SECRET і пароля),
   який браузер надсилає в заголовку Authorization: Bearer <токен>.
   Без бази сесій: перевірити токен = перерахувати підпис і глянути на термін дії.

   Ролі: 'admin' — повний доступ; 'demo' — демо-вхід без пароля для відвідувачів портфоліо
   (лише перегляд, персональні дані знеособлено — див. services/demo-mask.ts).
   Роль записана в підписаний payload, тож підробити її без секрету неможливо.

   Чому не cookie: сайт (netlify.app) і API (onrender.com) — різні домени, а браузери
   дедалі частіше блокують сторонні cookie. Токен у заголовку працює всюди. */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from '../http-error.js';

export type AdminRole = 'admin' | 'demo';

export interface AdminAuthOptions {
  password: string;
  secret: string;
  /** Скільки живе токен адміністратора; за замовчуванням 8 годин — робочий день */
  ttlMs?: number;
  /** Скільки живе демо-токен; за замовчуванням 1 година */
  demoTtlMs?: number;
  now?: () => Date;
}

export interface AdminAuth {
  checkPassword(candidate: string): boolean;
  issueToken(role?: AdminRole): { token: string; expiresAt: Date; role: AdminRole };
  /** Роль із дійсного токена або null, якщо токен підроблений, зіпсований чи прострочений */
  roleOf(token: string): AdminRole | null;
  /** true для дійсного токена будь-якої ролі */
  verifyToken(token: string): boolean;
  /** Middleware: пропускає далі лише з дійсним токеном; роль кладе в res.locals.adminRole */
  requireAdmin: RequestHandler;
  /** Middleware для змін (статус, видалення): демо-роль отримує 403 */
  forbidDemo: RequestHandler;
}

const ROLES: readonly AdminRole[] = ['admin', 'demo'];

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Порівняння за сталий час: час відповіді не підказує, скільки символів збіглося */
const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export const unauthorized = (message = 'Потрібно увійти в адмінку.') => new HttpError(401, 'UNAUTHORIZED', message);

export const demoReadOnly = () =>
  new HttpError(403, 'DEMO_READ_ONLY', 'У демо-режимі можна лише переглядати — зміни вимкнено.');

export function createAdminAuth({
  password,
  secret,
  ttlMs = 8 * 60 * 60 * 1000,
  demoTtlMs = 60 * 60 * 1000,
  now = () => new Date()
}: AdminAuthOptions): AdminAuth {
  const passwordHash = sha256(password);
  // Пароль — частина ключа: новий ADMIN_PASSWORD одразу скидає всі старі входи в адмінку
  const key = createHmac('sha256', secret).update('karpatskyi-shliakh:admin-tokens').update(passwordHash).digest();
  const sign = (payload: string) => createHmac('sha256', key).update(payload).digest('base64url');

  function roleOf(token: string): AdminRole | null {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    if (!sameBytes(Buffer.from(signature), Buffer.from(sign(payload)))) return null;
    try {
      const { sub, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!ROLES.includes(sub) || typeof exp !== 'number' || exp <= now().getTime()) return null;
      return sub as AdminRole;
    } catch {
      return null;
    }
  }

  return {
    checkPassword: (candidate) => sameBytes(sha256(candidate), passwordHash),

    issueToken(role = 'admin') {
      const expiresAt = new Date(now().getTime() + (role === 'demo' ? demoTtlMs : ttlMs));
      const payload = Buffer.from(JSON.stringify({ sub: role, exp: expiresAt.getTime() })).toString('base64url');
      return { token: `${payload}.${sign(payload)}`, expiresAt, role };
    },

    roleOf,

    verifyToken: (token) => roleOf(token) !== null,

    requireAdmin(req, res, next) {
      const [scheme, token] = (req.headers.authorization ?? '').split(' ');
      if (scheme !== 'Bearer' || !token) return next(unauthorized());
      const role = roleOf(token);
      if (!role) return next(unauthorized('Сесія завершилась — увійди ще раз.'));
      res.locals.adminRole = role;
      next();
    },

    forbidDemo(_req, res, next) {
      if (res.locals.adminRole !== 'admin') return next(demoReadOnly());
      next();
    }
  };
}
