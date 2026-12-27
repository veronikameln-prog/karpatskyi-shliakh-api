/* Налаштування із змінних середовища. Перевіряються при старті: якщо чогось бракує,
   сервер одразу падає зі зрозумілим повідомленням, а не ламається посеред запиту. */

import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean)),
  /** 1 — сервер стоїть за Render і Cloudflare: справжню IP беремо з X-Forwarded-For (див. trusted-proxies.ts) */
  TRUST_PROXY: z
    .enum(['0', '1'])
    .default('0')
    .transform((value) => value === '1'),
  /** Сповіщення в Telegram: токен бота від @BotFather і id чату. Обидва або жодного. */
  TELEGRAM_BOT_TOKEN: z
    .string()
    .regex(/^\d+:[\w-]{30,}$/, 'Токен бота має вигляд 123456789:AA…')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  TELEGRAM_CHAT_ID: z
    .string()
    .regex(/^-?\d+$/, "Id чату — число (для груп від'ємне)")
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Адмінка: пароль входу й секрет для підпису токенів. Увімкнена, лише коли задано обидва.
      Той самий секрет підписує й токени користувачів (з окремим виведеним ключем). */
  ADMIN_PASSWORD: z
    .string()
    .min(12, 'Пароль адмінки — щонайменше 12 символів')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  ADMIN_TOKEN_SECRET: z
    .string()
    .min(32, 'Секрет токенів — щонайменше 32 символи')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Листи (відновлення пароля) через Resend: ключ API, адреса відправника й адреса сайту для посилань у листах.
      Усі три або жодної; без них відновлення пароля вимкнене (503), решта API працює як зазвичай. */
  EMAIL_API_KEY: z
    .string()
    .regex(/^re_[\w-]{10,}$/, 'Ключ Resend має вигляд re_…')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  EMAIL_FROM: z
    .string()
    .regex(/^(?:[^<>]+ <[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/, "Відправник: email або «Ім'я <email>»")
    .optional()
    .or(z.literal('').transform(() => undefined)),
  SITE_URL: z
    .string()
    .url('SITE_URL — повна адреса сайту, напр. https://karpatskyi-shliakh.netlify.app')
    .transform((value) => value.replace(/\/+$/, ''))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Демо-вхід в адмінку (лише перегляд, контакти знеособлено). Вимкнути: ADMIN_DEMO=false */
  ADMIN_DEMO: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true')
})
  .refine((env) => Boolean(env.TELEGRAM_BOT_TOKEN) === Boolean(env.TELEGRAM_CHAT_ID), {
    message: 'TELEGRAM_BOT_TOKEN і TELEGRAM_CHAT_ID задаються разом',
    path: ['TELEGRAM_CHAT_ID']
  })
  .refine((env) => [env.EMAIL_API_KEY, env.EMAIL_FROM, env.SITE_URL].filter(Boolean).length % 3 === 0, {
    message: 'EMAIL_API_KEY, EMAIL_FROM і SITE_URL задаються разом',
    path: ['EMAIL_API_KEY']
  })
  .refine((env) => !env.ADMIN_PASSWORD || Boolean(env.ADMIN_TOKEN_SECRET), {
    // Секрет без пароля — нормально (Render генерує секрет одразу, пароль додається пізніше): адмінка просто вимкнена
    message: 'Для ADMIN_PASSWORD потрібен ще й ADMIN_TOKEN_SECRET',
    path: ['ADMIN_TOKEN_SECRET']
  });

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Неправильні змінні середовища:\n${details}`);
  }
  return parsed.data;
}
