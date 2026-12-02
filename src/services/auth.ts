/* Акаунти користувачів: реєстрація, вхід, профіль, зміна пароля, видалення акаунта. */

import { Prisma, type PrismaClient, type User } from '@prisma/client';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/passwords.js';
import { signInRequired, type UserAuth } from '../auth/user-auth.js';
import { HttpError } from '../http-error.js';
import type { ChangePasswordBody, DeleteAccountBody, LoginBody, ProfileBody, RegisterBody } from '../schemas/auth.js';

/** Що бачить браузер: без хеша пароля */
export const userDto = (user: User) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  createdAt: user.createdAt.toISOString()
});

const emailTaken = () =>
  new HttpError(409, 'EMAIL_TAKEN', 'Цей email уже зареєстровано.', { email: 'Цей email уже зареєстровано. Спробуй увійти.' });

export const accountBlocked = () => new HttpError(403, 'ACCOUNT_BLOCKED', 'Акаунт заблоковано. Напиши нам, якщо це помилка.');

const session = (auth: UserAuth, user: User) => ({ ...auth.issueToken(user.id, user.passwordHash), user: userDto(user) });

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
  // Про блокування кажемо лише після правильного пароля — інакше так можна перевіряти чужі email
  if (user.blockedAt) throw accountBlocked();
  return session(auth, user);
}

export async function me(prisma: PrismaClient, userId: number) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  // Акаунт видалили, а токен ще живий — просимо увійти знову
  if (!user) throw signInRequired('Сесія завершилась — увійди ще раз.');
  return { user: userDto(user) };
}

async function findUser(prisma: PrismaClient, userId: number) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw signInRequired('Сесія завершилась — увійди ще раз.');
  return user;
}

/** Неправильний пароль у формі налаштувань — 400 біля поля (а не 401: людина лишається в акаунті) */
const wrongPassword = (field: string) => new HttpError(400, 'WRONG_PASSWORD', 'Неправильний пароль.', { [field]: 'Неправильний пароль.' });

export async function updateProfile(prisma: PrismaClient, userId: number, body: ProfileBody) {
  await findUser(prisma, userId);
  const user = await prisma.user.update({ where: { id: userId }, data: { name: body.name } });
  return { user: userDto(user) };
}

/** Новий пароль виходить з акаунта на всіх інших пристроях; цей пристрій отримує свіжий токен */
export async function changePassword(prisma: PrismaClient, auth: UserAuth, userId: number, body: ChangePasswordBody) {
  const user = await findUser(prisma, userId);
  if (!(await verifyPassword(body.currentPassword, user.passwordHash))) throw wrongPassword('currentPassword');
  const updated = await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(body.newPassword) } });
  return session(auth, updated);
}

/** Видалення акаунта: зникають збережені походи; відгуки й заявки лишаються, але вже без прив'язки до акаунта */
export async function deleteAccount(prisma: PrismaClient, userId: number, body: DeleteAccountBody) {
  const user = await findUser(prisma, userId);
  if (!(await verifyPassword(body.password, user.passwordHash))) throw wrongPassword('password');
  await prisma.user.delete({ where: { id: userId } });
}
