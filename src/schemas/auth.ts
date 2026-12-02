/* Реєстрація й вхід користувачів сайту. Ім'я та email — ті самі правила, що у формах сайту. */

import { z } from 'zod';
import { emailField, honeypotField, nameField } from './fields.js';

export const PASSWORD = { min: 8, max: 200 } as const;

export const PASSWORD_MESSAGES = {
  empty: 'Придумай пароль.',
  short: `Пароль — щонайменше ${PASSWORD.min} символів.`,
  long: `Пароль — не довше ${PASSWORD.max} символів.`,
  weak: 'Додай у пароль хоча б одну літеру й одну цифру.'
} as const;

const newPassword = z
  .string({ message: PASSWORD_MESSAGES.empty })
  .min(1, PASSWORD_MESSAGES.empty)
  .min(PASSWORD.min, PASSWORD_MESSAGES.short)
  .max(PASSWORD.max, PASSWORD_MESSAGES.long)
  .refine((value) => /\p{L}/u.test(value) && /\d/.test(value), PASSWORD_MESSAGES.weak);

/** Email без урахування регістру: Olena@Example.com і olena@example.com — один акаунт */
const email = emailField.transform((value) => value.toLowerCase());

export const RegisterBody = z.object({
  name: nameField,
  email,
  password: newPassword,
  website: honeypotField
});
export type RegisterBody = z.infer<typeof RegisterBody>;

export const LoginBody = z.object({
  email,
  password: z.string({ message: 'Введи пароль.' }).min(1, 'Введи пароль.').max(PASSWORD.max, PASSWORD_MESSAGES.long)
});
export type LoginBody = z.infer<typeof LoginBody>;

/** Зміна імені в профілі */
export const ProfileBody = z.object({ name: nameField });
export type ProfileBody = z.infer<typeof ProfileBody>;

const currentPassword = z.string({ message: 'Введи поточний пароль.' }).min(1, 'Введи поточний пароль.').max(PASSWORD.max, PASSWORD_MESSAGES.long);

/** Зміна пароля: поточний пароль підтверджує, що це власник акаунта */
export const ChangePasswordBody = z.object({ currentPassword, newPassword });
export type ChangePasswordBody = z.infer<typeof ChangePasswordBody>;

/** Видалення акаунта — лише з паролем */
export const DeleteAccountBody = z.object({ password: currentPassword });
export type DeleteAccountBody = z.infer<typeof DeleteAccountBody>;

/** «Забули пароль?»: лист із посиланням на цей email (якщо такий акаунт є) */
export const PasswordResetRequestBody = z.object({ email });
export type PasswordResetRequestBody = z.infer<typeof PasswordResetRequestBody>;

/** Новий пароль за токеном із листа: ті самі правила, що при реєстрації */
export const PasswordResetConfirmBody = z.object({
  token: z.string({ message: 'Немає коду з листа.' }).trim().min(1, 'Немає коду з листа.').max(200, 'Посилання пошкоджене.'),
  newPassword
});
export type PasswordResetConfirmBody = z.infer<typeof PasswordResetConfirmBody>;
