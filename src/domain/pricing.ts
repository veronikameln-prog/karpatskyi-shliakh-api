/* Ціни й розрахунок вартості походу — ті самі, що в конструкторі на сайті (src/js/planner-calc.js).
   Тут лише суми; попередження й повна перевірка параметрів з'являться разом із POST /api/trips (етап 3). */

export type DifficultyKey = 'easy' | 'medium' | 'hard';
export type StayKey = 'tent' | 'hut' | 'hotel';
export type Extra = 'guide' | 'rent' | 'transfer';

/** Демонстраційні ціни, грн */
export const PRICES = {
  foodPerPersonDay: 450,
  stayPerPersonNight: { tent: 0, hut: 400, hotel: 1100 } satisfies Record<StayKey, number>,
  guidePerDay: 2500, // на всю групу
  rentPerPersonDay: 250,
  transferPerPerson: 700
} as const;

export interface TripInput {
  days: number;
  people: number;
  stay: StayKey;
  extras: Extra[];
}

export function tripCost({ days, people, stay, extras }: TripInput) {
  const has = (extra: Extra) => extras.includes(extra);
  const nights = days - 1;
  let total = PRICES.foodPerPersonDay * days * people;
  if (nights > 0) total += PRICES.stayPerPersonNight[stay] * nights * people;
  if (has('guide')) total += PRICES.guidePerDay * days;
  if (has('rent')) total += PRICES.rentPerPersonDay * days * people;
  if (has('transfer')) total += PRICES.transferPerPerson * people;
  return { nights, total, perPerson: Math.round(total / people) };
}

/** Орієнтовна вартість маршруту з особи для фільтра «Бюджет»: 2 людини, колиба, трансфер */
export function estimatePerPerson(route: { days: number }) {
  return tripCost({ days: route.days, people: 2, stay: 'hut', extras: ['transfer'] }).perPerson;
}
