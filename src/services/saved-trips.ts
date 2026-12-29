/* «Мої походи»: походи з конструктора, збережені в акаунт.
   Суму рахує сервер (як для /plans) — сумі з браузера не довіряємо. Чужі походи не видно й не видалити:
   кожен запит фільтрується за userId із токена. */

import { Difficulty, Prisma, Stay, type PrismaClient, type SavedTrip } from '@prisma/client';
import { signInRequired } from '../auth/user-auth.js';
import { calculateTrip, type DifficultyKey, type Extra, type StayKey } from '../domain/planner.js';
import { conflict, notFound } from '../http-error.js';
import type { TripParams } from '../schemas/trip.js';
import { assertRegion } from './trips.js';

/** Більше не потрібно: це закладки, а не архів */
export const SAVED_TRIPS_LIMIT = 50;

const DIFFICULTY_IN = { easy: Difficulty.EASY, medium: Difficulty.MEDIUM, hard: Difficulty.HARD } as const;
const STAY_IN = { tent: Stay.TENT, hut: Stay.HUT, hotel: Stay.HOTEL } as const;
const DIFFICULTY_OUT: Record<Difficulty, DifficultyKey> = { EASY: 'easy', MEDIUM: 'medium', HARD: 'hard' };
const STAY_OUT: Record<Stay, StayKey> = { TENT: 'tent', HUT: 'hut', HOTEL: 'hotel' };

function toSavedTripJson(trip: SavedTrip) {
  const extras = (['guide', 'rent', 'transfer'] as const).filter((extra) => trip[extra]) as Extra[];
  const input = {
    region: trip.regionId ?? 'any',
    days: trip.days,
    people: trip.people,
    difficulty: DIFFICULTY_OUT[trip.difficulty],
    stay: STAY_OUT[trip.stay],
    extras,
    ...(trip.routeId && { route: trip.routeId })
  };
  return {
    id: trip.id,
    title: trip.title,
    input,
    total: trip.total,
    perPerson: Math.round(trip.total / trip.people),
    createdAt: trip.createdAt.toISOString()
  };
}

export async function listSavedTrips(prisma: PrismaClient, userId: number) {
  const trips = await prisma.savedTrip.findMany({ where: { userId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return { items: trips.map(toSavedTripJson), limit: SAVED_TRIPS_LIMIT };
}

export async function saveTrip(prisma: PrismaClient, userId: number, params: TripParams & { title?: string; route?: string }) {
  await assertRegion(prisma, params.region);
  if ((await prisma.savedTrip.count({ where: { userId } })) >= SAVED_TRIPS_LIMIT) {
    throw conflict('TRIP_LIMIT', `Можна зберегти до ${SAVED_TRIPS_LIMIT} походів. Видали непотрібні й спробуй ще раз.`);
  }
  const { total } = calculateTrip(params);
  // Маршруту вже немає в каталозі — похід усе одно зберігаємо, конструктор підбере інший
  const route = params.route ? await prisma.route.findUnique({ where: { id: params.route }, select: { id: true } }) : null;
  const trip = await prisma.savedTrip
    .create({
      data: {
        userId,
        title: params.title,
        routeId: route?.id,
        regionId: params.region === 'any' ? null : params.region,
        days: params.days,
        people: params.people,
        difficulty: DIFFICULTY_IN[params.difficulty],
        stay: STAY_IN[params.stay],
        guide: params.extras.includes('guide'),
        rent: params.extras.includes('rent'),
        transfer: params.extras.includes('transfer'),
        total
      }
    })
    .catch((error: unknown) => {
      // Акаунт видалили, а токен ще живий — зовнішній ключ не знайде користувача
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw signInRequired('Сесія завершилась — увійди ще раз.');
      throw error;
    });
  return toSavedTripJson(trip);
}

export async function deleteSavedTrip(prisma: PrismaClient, userId: number, id: number) {
  // deleteMany з userId: чужий похід поводиться так само, як неіснуючий
  const { count } = await prisma.savedTrip.deleteMany({ where: { id, userId } });
  if (!count) throw notFound('Похід не знайдено.');
}

export async function renameSavedTrip(prisma: PrismaClient, userId: number, id: number, title: string | null) {
  // updateMany з userId: чужий похід поводиться так само, як неіснуючий
  const { count } = await prisma.savedTrip.updateMany({ where: { id, userId }, data: { title } });
  if (!count) throw notFound('Похід не знайдено.');
  return toSavedTripJson(await prisma.savedTrip.findUniqueOrThrow({ where: { id } }));
}
