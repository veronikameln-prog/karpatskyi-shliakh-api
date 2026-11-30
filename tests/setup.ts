/* Підключається до кожного тестового процесу (--import): тести працюють з окремою базою
   karpaty_test (створюється docker/init-test-db.sql), міграції застосовуються один раз. */

import { execSync } from 'node:child_process';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://karpaty:karpaty@localhost:5434/karpaty_test?schema=public';

// Головний процес раннера мігрує базу; дочірні процеси успадковують прапорець і не повторюють
if (!process.env.TEST_DB_MIGRATED) {
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
  process.env.TEST_DB_MIGRATED = '1';
}
