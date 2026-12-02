/* Відновлення пароля через email: «Забули пароль?» → лист з одноразовим посиланням → новий пароль.
   Токен — 32 випадкові байти (base64url), живе лише в листі; у базі зберігається його sha256-хеш.
   Посилання діє годину й один раз; новий лист чи зміна пароля роблять старі посилання недійсними.
   Новий пароль змінює хеш, а з ним і «версію пароля» в токенах входу — старі входи на всіх пристроях скидаються. */

import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient, User } from '@prisma/client';
import { hashPassword } from '../auth/passwords.js';
import type { UserAuth } from '../auth/user-auth.js';
import { HttpError } from '../http-error.js';
import type { Email } from '../notify/mailer.js';
import type { PasswordResetConfirmBody, PasswordResetRequestBody } from '../schemas/auth.js';
import { accountBlocked, userDto } from './auth.js';

export const RESET_TTL_MS = 60 * 60 * 1000;

export const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

/** Лист українською: текстова й HTML-версії з тим самим посиланням */
export function resetEmail(user: Pick<User, 'name' | 'email'>, link: string): Email {
  const subject = 'Відновлення пароля — Карпатський шлях';
  const text = [
    `Привіт, ${user.name}!`,
    '',
    'Хтось (сподіваємось, саме ти) попросив змінити пароль до акаунта на сайті «Карпатський шлях».',
    'Щоб придумати новий пароль, відкрий посилання (діє 1 годину й лише один раз):',
    link,
    '',
    'Якщо лист прийшов несподівано, просто проігноруй його — пароль лишиться тим самим.',
    '',
    '— Карпатський шлях'
  ].join('\n');
  const safeLink = escapeHtml(link);
  const html = `<!doctype html>
<html lang="uk"><body style="margin:0;padding:24px;background:#f5f3ee;font-family:Arial,Helvetica,sans-serif;color:#1f2a24">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
    <p style="margin:0 0 16px;font-size:18px;font-weight:bold">Привіт, ${escapeHtml(user.name)}!</p>
    <p style="margin:0 0 16px;line-height:1.5">Хтось (сподіваємось, саме ти) попросив змінити пароль до акаунта на сайті «Карпатський шлях».</p>
    <p style="margin:24px 0"><a href="${safeLink}" style="display:inline-block;background:#2f5d46;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;font-weight:bold">Придумати новий пароль</a></p>
    <p style="margin:0 0 16px;line-height:1.5;font-size:14px;color:#55625a">Посилання діє 1 годину й лише один раз. Якщо кнопка не працює, скопіюй адресу в браузер:<br><a href="${safeLink}" style="color:#2f5d46;word-break:break-all">${safeLink}</a></p>
    <p style="margin:0;line-height:1.5;font-size:14px;color:#55625a">Якщо лист прийшов несподівано, просто проігноруй його — пароль лишиться тим самим.</p>
  </div>
</body></html>`;
  return { to: user.email, subject, text, html };
}

/**
 * Створює одноразовий токен і повертає лист для надсилання — або null, якщо такого акаунта немає.
 * Відповідь клієнту однакова в обох випадках, тож перебором email не дізнатися, хто зареєстрований.
 */
export async function createPasswordReset(
  prisma: PrismaClient,
  body: PasswordResetRequestBody,
  { siteUrl, now }: { siteUrl: string; now: Date }
): Promise<Email | null> {
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  // Заблокованому акаунту лист не надсилаємо (відповідь та сама) — інакше блокування можна було б обійти
  if (!user || user.blockedAt) return null;

  const token = randomBytes(32).toString('base64url');
  await prisma.$transaction([
    // Діє лише найсвіжіший лист; заразом прибираємо давно прострочені записи
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
    prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } }),
    prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashResetToken(token), expiresAt: new Date(now.getTime() + RESET_TTL_MS) }
    })
  ]);
  return resetEmail(user, `${siteUrl}/account.html#reset=${token}`);
}

const invalidToken = () =>
  new HttpError(400, 'INVALID_RESET_TOKEN', 'Посилання для відновлення пароля недійсне або застаріло. Попроси новий лист.');

/** Новий пароль за токеном із листа → сесія, як після входу */
export async function confirmPasswordReset(prisma: PrismaClient, auth: UserAuth, body: PasswordResetConfirmBody, now: Date) {
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(body.token) },
    include: { user: { select: { blockedAt: true } } }
  });
  if (!record || record.usedAt || record.expiresAt <= now) throw invalidToken();
  // Посилання надіслане до блокування — пароль не змінюємо й сесію не видаємо, як і при вході
  if (record.user.blockedAt) throw accountBlocked();

  const passwordHash = await hashPassword(body.newPassword);
  const user = await prisma.$transaction(async (tx) => {
    // Позначаємо використаним умовно: з двох одночасних запитів з тим самим токеном пройде лише один
    const claimed = await tx.passwordResetToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: now } });
    if (claimed.count !== 1) throw invalidToken();
    await tx.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: now } });
    return tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
  });
  return { ...auth.issueToken(user.id, user.passwordHash), user: userDto(user) };
}
