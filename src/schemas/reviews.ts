/* Відгуки й збережені плани: тіло форми відгуку, пагінація, ідентифікатор плану. */

import { z } from 'zod';
import { honeypotField, nameField } from './fields.js';

/** Межі тексту відгуку — ті самі, що у формі на сторінці маршруту (src/js/reviews.js) */
export const REVIEW_TEXT = { min: 20, max: 800 } as const;

const RATING = 'Оцінка — ціле число від 1 до 5.';
const TEXT_SHORT = `Розкажи трохи більше — щонайменше ${REVIEW_TEXT.min} символів.`;
const TEXT_LONG = `Максимум ${REVIEW_TEXT.max} символів.`;

/** Лишає переноси рядків, але прибирає керівні символи й зайві порожні рядки */
const cleanText = (value: string) =>
  value
    .normalize('NFC')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export const ReviewBody = z.object({
  name: nameField,
  rating: z.number({ message: RATING }).int({ message: RATING }).min(1, RATING).max(5, RATING),
  text: z
    .string({ message: TEXT_SHORT })
    .transform(cleanText)
    .pipe(z.string().min(REVIEW_TEXT.min, TEXT_SHORT).max(REVIEW_TEXT.max, TEXT_LONG)),
  website: honeypotField
});
export type ReviewBody = z.infer<typeof ReviewBody>;

/** Зміна свого відгуку з акаунта: оцінка й текст (ім'я автора лишається тим, що було) */
export const EditReviewBody = ReviewBody.pick({ rating: true, text: true });
export type EditReviewBody = z.infer<typeof EditReviewBody>;

const page = z.coerce.number({ message: 'Сторінка — число' }).int().min(1, 'Сторінки рахуються з 1').default(1);
const limit = (fallback: number) =>
  z.coerce.number({ message: 'Ліміт — число' }).int().min(1, 'Ліміт — від 1 до 20').max(20, 'Ліміт — від 1 до 20').default(fallback);

export const RouteReviewsQuery = z.object({ page, limit: limit(5) });
export type RouteReviewsQuery = z.infer<typeof RouteReviewsQuery>;

export const FeaturedQuery = z.object({ limit: limit(8) });

export const PLAN_ID = /^[0-9A-Za-z]{8}$/;
