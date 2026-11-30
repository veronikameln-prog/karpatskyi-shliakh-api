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
  /** Скільки проксі стоїть перед сервером (Render — 1), щоб ліміти запитів бачили справжню IP-адресу */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0)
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
