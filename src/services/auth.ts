/* Акаунти користувачів: реєстрація, вхід, профіль. */

import { Prisma, type PrismaClient, type User } from '@prisma/client';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/passwords.js';
import { signInRequired, type UserAuth } from '../auth/user-auth.js';
import { HttpError } from '../http-error.js';
import type { LoginBody, RegisterBody } from '../schemas/auth.js';

/** Що бачить браузер: без хеша пароля */
export const userDto = (user: User) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  createdAt: user.createdAt.toISOString()
});

const emailTaken = () =>
  new HttpError(409, 'EMAIL_TAKEN', 'Цей email уже зареєстровано.', { email: 'Цей email уже зареєстровано. Спробуй увійти.' });

const session = (auth: UserAuth, user: User) => ({ ...auth.issueToken(user.id), user: userDto(user) });

export async function register(prisma: PrismaClient, auth: UserAuth, body: RegisterBody) {
  // Бот заповнив пастку — не створюємо акаунт і не видаємо токен
  if (body.website) throw new HttpError(400, 'VALIDATION_ERROR', 'Перевір поля форми.');
  const passwordHash = await hashPassword(body.password);
  try {
    const user = await prisma.user.create({ data: { name: body.name, email: body.email, passwordHash } });
    return session(auth, user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw emailTaken();
    throw error;
  }
}

export async function login(prisma: PrismaClient, auth: UserAuth, body: LoginBody) {
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  // Перевіряємо пароль навіть для неіснуючого email — час відповіді однаковий, акаунти не перебрати
  const valid = await verifyPassword(body.password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !valid) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Неправильний email або пароль.');
  return session(auth, user);
}

export async function me(prisma: PrismaClient, userId: number) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  // Акаунт видалили, а токен ще живий — просимо увійти знову
  if (!user) throw signInRequired('Сесія завершилась — увійди ще раз.');
  return { user: userDto(user) };
}
