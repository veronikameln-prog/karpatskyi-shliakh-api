/* Адмінка: вхід, фільтри списків, зміна статусів. */

import { z } from 'zod';

export const LoginInput = z.object({
  password: z.string({ error: 'Введи пароль.' }).min(1, 'Введи пароль.').max(200)
});

export const REVIEW_STATUSES = ['pending', 'published', 'rejected'] as const;
export type ReviewStatusKey = (typeof REVIEW_STATUSES)[number];

export const REQUEST_STATUSES = ['new', 'in_progress', 'done', 'cancelled'] as const;
export type RequestStatusKey = (typeof REQUEST_STATUSES)[number];

const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(20);

export const ReviewsAdminQuery = z.object({
  status: z.enum(REVIEW_STATUSES, { error: 'Статус відгуку: pending, published або rejected.' }).optional(),
  page,
  pageSize
});

export const RequestsAdminQuery = z.object({
  status: z.enum(REQUEST_STATUSES, { error: 'Статус: new, in_progress, done або cancelled.' }).optional(),
  page,
  pageSize
});

export const UsersAdminQuery = z.object({
  q: z.string().trim().max(100, 'Пошук — до 100 символів.').optional().transform((value) => value || undefined),
  /** true — лише заблоковані, false — лише активні; без параметра — усі */
  blocked: z.enum(['true', 'false'], { error: 'blocked: true або false.' }).optional().transform((value) => (value === undefined ? undefined : value === 'true')),
  page,
  pageSize
});

export const UserBlockUpdate = z.object({
  blocked: z.boolean({ error: 'blocked: true або false.' })
});

export const ReviewStatusUpdate = z.object({
  status: z.enum(REVIEW_STATUSES, { error: 'Статус відгуку: pending, published або rejected.' }),
  /** Що саме бачив модератор: якщо автор тим часом змінив відгук — 409, а не публікація непрочитаного */
  seen: z.object({ rating: z.number().int(), text: z.string().max(1000) }).optional()
});
export type ReviewStatusUpdate = z.infer<typeof ReviewStatusUpdate>;

export const RequestStatusUpdate = z.object({
  status: z.enum(REQUEST_STATUSES, { error: 'Статус: new, in_progress, done або cancelled.' })
});

/** id у шляху: /reviews/42; не більший за найбільше число в стовпці id (INT у Postgres) */
export const IdParam = z.coerce.number({ error: 'Невірний id.' }).int('Невірний id.').positive('Невірний id.').max(2_147_483_647, 'Невірний id.');
