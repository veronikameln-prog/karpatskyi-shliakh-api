/* Плани походу за коротким посиланням (planner.html?plan=…): зберегти результат конструктора й відкрити його пізніше.
   Суму рахує сервер тією ж функцією, що й /trips/quote, — сумі з браузера не довіряємо. */

import { randomInt } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { calculateTrip } from '../domain/planner.js';
import { notFound } from '../http-error.js';
import { PLAN_ID } from '../schemas/reviews.js';
import type { TripParams } from '../schemas/trip.js';
import { assertRegion } from './trips.js';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 62^8 ≈ 2·10^14 варіантів: чужий план не вгадати перебором */
const newPlanId = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const shareLink = (id: string) => `/planner.html?plan=${id}`;

function toPlanJson(plan: { id: string; input: Prisma.JsonValue; total: number; perPerson: number; views: number; createdAt: Date }) {
  return {
    id: plan.id,
    share: shareLink(plan.id),
    input: plan.input as TripParams,
    total: plan.total,
    perPerson: plan.perPerson,
    views: plan.views,
    createdAt: plan.createdAt.toISOString()
  };
}

export async function createPlan(prisma: PrismaClient, params: TripParams) {
  await assertRegion(prisma, params.region);
  const { total, perPerson } = calculateTrip(params);
  const input = { region: params.region, days: params.days, people: params.people, difficulty: params.difficulty, stay: params.stay, extras: params.extras };
  // Збіг id малоймовірний, але можливий — тоді просто генеруємо новий
  for (let attempt = 0; ; attempt += 1) {
    try {
      return toPlanJson(await prisma.plan.create({ data: { id: newPlanId(), input, total, perPerson } }));
    } catch (error) {
      const duplicate = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
      if (!duplicate || attempt >= 4) throw error;
    }
  }
}

export async function getPlan(prisma: PrismaClient, id: string) {
  if (!PLAN_ID.test(id)) throw notFound('План не знайдено.');
  try {
    // Лічильник переглядів — для статистики, якими планами діляться
    return toPlanJson(await prisma.plan.update({ where: { id }, data: { views: { increment: 1 } } }));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw notFound('План не знайдено.');
    throw error;
  }
}
