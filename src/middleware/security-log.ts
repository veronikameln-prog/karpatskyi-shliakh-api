/* Підозрілі відповіді — окремим рядком у журналі (рівень warn, event: "security"), щоб їх легко шукати в логах Render:
   невдалі входи й паролі, заборонені дії, перевищені ліміти. Тіло запиту, паролі й токени сюди не потрапляють. */

import type { RequestHandler } from 'express';

const SUSPICIOUS = new Set([401, 403, 429]);
/** Неправильний пароль чи недійсне посилання тут — це 400 */
const PASSWORD_CHECKS = /^\/api\/(auth\/password-reset\/confirm|me(\/password)?)\/?$/;

export const securityLog: RequestHandler = (req, res, next) => {
  const path = req.path; // вкладені роутери змінюють req.url
  res.on('finish', () => {
    if (!SUSPICIOUS.has(res.statusCode) && !(res.statusCode === 400 && PASSWORD_CHECKS.test(path))) return;
    req.log?.warn({ event: 'security', status: res.statusCode, method: req.method, path, ip: req.ip }, 'Підозріла активність');
  });
  next();
};
