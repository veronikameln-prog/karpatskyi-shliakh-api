/* Спільні поля форм (Zod): ім'я, email, телефон, згода, пастка для ботів. */

import { z } from 'zod';
import { FIELD_MESSAGES as M, PATTERNS } from '../domain/contact.js';

const text = (empty: string) => z.string({ message: empty }).trim();

/** Лишає переноси рядків, але прибирає керівні символи й зайві порожні рядки */
export const cleanText = (value: string) =>
  value
    .normalize('NFC')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export const nameField = text(M.nameEmpty)
  .min(1, M.nameEmpty)
  .min(2, M.nameShort)
  .regex(PATTERNS.name, M.nameFormat);

export const emailField = text(M.emailEmpty).min(1, M.emailEmpty).max(254, M.emailFormat).regex(PATTERNS.email, M.emailFormat);

/** Телефон із маски «+380 67 123 45 67» → «+380671234567» */
export const phoneField = z
  .string({ message: M.phoneEmpty })
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().min(1, M.phoneEmpty).regex(PATTERNS.phone, M.phoneFormat));

/** Необов'язковий телефон: порожній рядок або відсутнє поле — undefined */
export const optionalPhoneField = z
  .string()
  .optional()
  .transform((value) => value?.replace(/\s/g, '') || undefined)
  .pipe(z.string().regex(PATTERNS.phone, M.phoneFormat).optional());

export const consentField = z.literal(true, { message: M.consent });

/**
 * Пастка для ботів (honeypot): поле сховане від людей, тож заповнює його лише бот.
 * Таку заявку сервер «приймає», але не зберігає — бот не дізнається, що його відсіяли.
 */
export const honeypotField = z.string().max(200).optional();
