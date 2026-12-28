/* Правила каталогу, спільні для seed, пошуку й (згодом) адмінки. */

import { estimatePerPerson } from './planner.js';

/** Пошук без урахування регістру й апострофів: «хомяк» знайде «Хом'як» — як у каталозі на сайті */
export const normalizeSearch = (text: string) =>
  text.toLowerCase().replace(/['ʼ’`]/g, '').replace(/\s+/g, ' ').trim();

/** Для contains у Prisma: %, _ і \\ у LIKE — спецсимволи, а людина шукає їх буквально */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/** Похідні поля маршруту, які зберігаються в базі для фільтрів */
export function routeDerivedFields(route: { name: string; start: string; days: number }, regionName: string) {
  return {
    searchText: normalizeSearch(`${route.name} ${regionName} ${route.start}`).slice(0, 400),
    estimatePerPerson: estimatePerPerson(route)
  };
}
