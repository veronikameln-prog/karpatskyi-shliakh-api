/* Спільне для тестів: клієнт тестової бази, очищення таблиць і застосунок без логів. */

import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';

export const prisma = new PrismaClient();

/** Очищає всі таблиці (порядок не важливий завдяки CASCADE) і скидає лічильники id */
export async function resetDb() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "PasswordResetToken", "Review", "SavedTrip", "TripRequest", "ContactMessage", "Plan", "IdempotencyRecord", "RateLimitCounter", "User", "Route", "Region" RESTART IDENTITY CASCADE'
  );
}

export function testApp() {
  return createApp({ prisma, corsOrigins: ['http://localhost:5173'], logging: false });
}
