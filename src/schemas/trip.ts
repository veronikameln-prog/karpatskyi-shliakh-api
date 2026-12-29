/* Параметри конструктора походу, заявка на похід і форма «Напиши нам». */

import { z } from 'zod';
import { FIELD_MESSAGES as M, MESSAGE } from '../domain/contact.js';
import { parseCount, type CountField } from '../domain/planner.js';
import { cleanText, consentField, emailField, honeypotField, nameField, optionalPhoneField, phoneField } from './fields.js';

/** Кількість днів/людей: приймає і число, і рядок з поля форми; повідомлення — ті самі, що на сайті */
const count = (field: CountField) =>
  z.unknown().transform((raw, ctx) => {
    const result = parseCount(raw, field);
    if (result.error !== undefined) {
      ctx.addIssue({ code: 'custom', message: result.error });
      return z.NEVER;
    }
    return result.value;
  });

export const TripParams = z.object({
  region: z.union([z.literal('any'), z.string().regex(/^[a-z0-9-]{1,40}$/)], { message: 'Невідомий регіон' }).default('any'),
  days: count('days'),
  people: count('people'),
  difficulty: z.enum(['easy', 'medium', 'hard'], { message: 'Обери складність' }),
  stay: z.enum(['tent', 'hut', 'hotel'], { message: 'Обери житло' }),
  extras: z
    .array(z.enum(['guide', 'rent', 'transfer'], { message: 'Невідома послуга' }))
    .max(3)
    .default([])
    .transform((extras) => [...new Set(extras)])
});
export type TripParams = z.infer<typeof TripParams>;

export const TripRequestBody = TripParams.extend({
  name: nameField,
  email: emailField,
  phone: optionalPhoneField,
  comment: z.string().transform(cleanText).pipe(z.string().max(MESSAGE.max, M.messageLong)).optional().transform((value) => value || undefined),
  consent: consentField,
  website: honeypotField
});
export type TripRequestBody = z.infer<typeof TripRequestBody>;

export const ContactBody = z.object({
  name: nameField,
  email: emailField,
  phone: phoneField,
  message: z
    .string({ message: M.messageEmpty })
    .transform(cleanText)
    .pipe(z.string().min(1, M.messageEmpty).min(MESSAGE.min, M.messageShort).max(MESSAGE.max, M.messageLong)),
  consent: consentField,
  website: honeypotField
});
export type ContactBody = z.infer<typeof ContactBody>;

/** Назва походу: без пробілів по краях, до 80 символів, без керівних символів (переносів рядка, табуляцій тощо) */
export const TRIP_TITLE_MAX = 80;
const tripTitle = z
  .string({ message: 'Назва має бути текстом.' })
  .trim()
  .max(TRIP_TITLE_MAX, `Назва — не довше ${TRIP_TITLE_MAX} символів.`)
  .regex(/^\P{Cc}*$/u, 'Назва містить недопустимі символи.');

/** Похід, який зберігають в акаунт: ті самі параметри + необов'язкові назва й обраний маршрут */
export const SaveTripBody = TripParams.extend({
  route: z.string().regex(/^[a-z0-9-]{1,60}$/, 'Неправильний ідентифікатор').optional(),
  title: tripTitle.optional().transform((value) => value || undefined)
});
export type SaveTripBody = z.infer<typeof SaveTripBody>;

/** Перейменування збереженого походу: порожня назва (чи null) прибирає назву */
export const RenameTripBody = z.object({
  title: tripTitle.nullable().transform((value) => value || null)
});
export type RenameTripBody = z.infer<typeof RenameTripBody>;
