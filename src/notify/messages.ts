/* Тексти сповіщень у Telegram (HTML-розмітка). Усе, що ввів користувач, екранується —
   інакше ім'я на кшталт «<b>…» зламало б розмітку або підробило б вигляд повідомлення. */

import type { ContactMessage, Review, TripRequest } from '@prisma/client';

export const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const DIFFICULTY: Record<string, string> = { EASY: 'легкий', MEDIUM: 'середній', HARD: 'складний' };
const STAY: Record<string, string> = { TENT: 'намет', HUT: 'колиба', HOTEL: 'готель' };

const uah = (n: number) => new Intl.NumberFormat('uk-UA').format(n).replace(/ /g, ' ') + ' грн';
const line = (label: string, value: string | number | null | undefined) =>
  value === null || value === undefined || value === '' ? null : `<b>${label}:</b> ${escapeHtml(String(value))}`;
const join = (lines: (string | null)[]) => lines.filter((l) => l !== null).join('\n');
const quote = (text: string | null) => (text ? `<blockquote>${escapeHtml(text)}</blockquote>` : null);

export function reviewMessage(review: Review, routeName: string, title = 'Новий відгук на модерацію'): string {
  return join([
    `⭐ <b>${title}</b> · #${review.id}`,
    line('Маршрут', routeName),
    line('Автор', review.authorName),
    review.userId ? '👤 з акаунта на сайті' : null,
    `<b>Оцінка:</b> ${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}`,
    '',
    quote(review.text),
    '',
    'Схвалити чи відхилити — в адмінці сайту.'
  ]);
}

export function tripRequestMessage(request: TripRequest, regionName: string | null): string {
  const extras = [request.guide && 'гід', request.rent && 'прокат', request.transfer && 'трансфер'].filter(Boolean).join(', ');
  return join([
    `🏔 <b>Заявка на похід</b> · #${request.id}`,
    line("Ім'я", request.name),
    line('Email', request.email),
    line('Телефон', request.phone),
    request.userId ? '👤 з акаунта на сайті' : null,
    '',
    line('Регіон', regionName ?? 'будь-який'),
    line('Тривалість', `${request.days} дн., ${request.people} ос.`),
    line('Складність', DIFFICULTY[request.difficulty]),
    line('Ночівля', STAY[request.stay]),
    line('Додатково', extras),
    line('Разом', uah(request.total)),
    request.comment ? '' : null,
    quote(request.comment)
  ]);
}

export function adminLockoutMessage(ip: string | undefined): string {
  return join(['🔒 <b>Хтось підбирає пароль адмінки</b>', line('IP', ip), 'Вхід із цієї адреси закрито на 15 хвилин. Якщо це не ти — перевір, чи надійний пароль.']);
}

export function contactMessage(message: ContactMessage): string {
  return join([
    `📩 <b>Повідомлення з сайту</b> · #${message.id}`,
    line("Ім'я", message.name),
    line('Email', message.email),
    line('Телефон', message.phone),
    '',
    quote(message.message)
  ]);
}
