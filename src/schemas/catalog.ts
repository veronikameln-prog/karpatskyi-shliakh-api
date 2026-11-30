/* Перевірка параметрів запитів каталогу. Назви й значення — ті самі, що в адресі каталогу на сайті
   (routes.html?region=gorgany&difficulty=easy&days=1&budget=3000&sort=days). */

import { z } from 'zod';

const slug = z.string().regex(/^[a-z0-9-]{1,60}$/, 'Неправильний ідентифікатор');

export const SORTS = ['popular', 'days', 'distance', 'peak'] as const;

export const RoutesQuery = z.object({
  q: z.string().trim().max(60, 'Пошуковий запит — до 60 символів').optional(),
  region: z.union([z.literal('all'), slug]).default('all'),
  difficulty: z.enum(['all', 'easy', 'medium', 'hard'], { message: 'Складність: easy, medium або hard' }).default('all'),
  days: z.enum(['all', '1', '2-3'], { message: 'Тривалість: 1 або 2-3' }).default('all'),
  /** Максимальна орієнтовна вартість з особи, грн; 0 — без обмеження */
  budget: z.coerce.number({ message: 'Бюджет — число' }).int('Бюджет — ціле число').min(0, 'Бюджет не може бути від’ємним').max(1_000_000).default(0),
  sort: z.enum(SORTS, { message: `Сортування: ${SORTS.join(', ')}` }).default('popular'),
  page: z.coerce.number({ message: 'Сторінка — число' }).int().min(1, 'Сторінки рахуються з 1').max(1000).default(1),
  limit: z.coerce.number({ message: 'Ліміт — число' }).int().min(1).max(50, 'Не більше 50 маршрутів за раз').default(9)
});
export type RoutesQuery = z.infer<typeof RoutesQuery>;

export const SlugParam = slug;

export const ReviewsQuery = z.object({
  route: slug.optional(),
  limit: z.coerce.number({ message: 'Ліміт — число' }).int().min(1).max(50).default(20)
});
export type ReviewsQuery = z.infer<typeof ReviewsQuery>;
