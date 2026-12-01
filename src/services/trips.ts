/* Конструктор походу на сервері: розрахунок, підбір маршрутів, заявки на похід і повідомлення з форми. */

import { Difficulty, Stay, type PrismaClient } from '@prisma/client';
import { calculateTrip, matchRoutes, type TripValues } from '../domain/planner.js';
import { HttpError } from '../http-error.js';
import type { ContactBody, TripParams, TripRequestBody } from '../schemas/trip.js';
import { contactMessage, tripRequestMessage } from '../notify/messages.js';
import type { Notify } from './reviews.js';
import { toRouteJson } from './serializers.js';

const DIFFICULTY = { easy: Difficulty.EASY, medium: Difficulty.MEDIUM, hard: Difficulty.HARD } as const;
const STAY = { tent: Stay.TENT, hut: Stay.HUT, hotel: Stay.HOTEL } as const;

/** Скільки підібраних маршрутів показувати в результаті (як на сайті) */
const MATCH_LIMIT = 4;

export async function assertRegion(prisma: PrismaClient, region: string) {
  if (region === 'any') return;
  const exists = await prisma.region.count({ where: { id: region } });
  if (!exists) throw new HttpError(400, 'VALIDATION_ERROR', 'Перевір поля форми.', { region: 'Невідомий регіон' });
}

export async function quoteTrip(prisma: PrismaClient, params: TripParams) {
  await assertRegion(prisma, params.region);
  const values: TripValues = params;
  const trip = calculateTrip(values);

  const routes = (await prisma.route.findMany({ orderBy: [{ popularity: 'desc' }, { id: 'asc' }] })).map(toRouteJson);
  const { routes: matched, relaxed } = matchRoutes(routes, values);

  return {
    values,
    ...trip,
    routes: matched.slice(0, MATCH_LIMIT),
    matchedCount: matched.length,
    relaxed
  };
}

const REQUEST_RECEIVED = "Заявку надіслано. Зв'яжемося з тобою протягом доби.";

export async function createTripRequest(prisma: PrismaClient, body: TripRequestBody, notify: Notify = () => {}, userId?: number) {
  await assertRegion(prisma, body.region);
  // Суму рахує сервер: що б не прислав браузер, у заявку потрапляє чесний розрахунок
  const { total, perPerson } = calculateTrip(body);

  // Бот заповнив сховане поле — відповідаємо як зазвичай, але нічого не зберігаємо
  if (body.website) return { id: null, total, perPerson, message: REQUEST_RECEIVED };

  // Акаунт могли видалити, поки токен ще живий, — тоді заявка просто без автора
  const authorId = userId && (await prisma.user.count({ where: { id: userId } })) ? userId : null;

  const request = await prisma.tripRequest.create({
    data: {
      userId: authorId,
      name: body.name,
      email: body.email,
      phone: body.phone ?? null,
      comment: body.comment ?? null,
      regionId: body.region === 'any' ? null : body.region,
      days: body.days,
      people: body.people,
      difficulty: DIFFICULTY[body.difficulty],
      stay: STAY[body.stay],
      guide: body.extras.includes('guide'),
      rent: body.extras.includes('rent'),
      transfer: body.extras.includes('transfer'),
      total
    }
  });
  const region = request.regionId ? await prisma.region.findUnique({ where: { id: request.regionId }, select: { name: true } }) : null;
  notify(tripRequestMessage(request, region?.name ?? null));
  return { id: request.id, total, perPerson, message: REQUEST_RECEIVED };
}

const CONTACT_RECEIVED = 'Повідомлення отримано. Відповімо протягом доби.';

export async function createContactMessage(prisma: PrismaClient, body: ContactBody, notify: Notify = () => {}) {
  if (body.website) return { id: null, message: CONTACT_RECEIVED };
  const message = await prisma.contactMessage.create({
    data: { name: body.name, email: body.email, phone: body.phone, message: body.message }
  });
  notify(contactMessage(message));
  return { id: message.id, message: CONTACT_RECEIVED };
}
