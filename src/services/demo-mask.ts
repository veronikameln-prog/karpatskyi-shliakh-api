/* Знеособлення даних для демо-входу в адмінку.
   Відвідувач портфоліо (чи викладач) бачить, як працює модерація — списки, вкладки, лічильники, —
   але не бачить справжніх контактів людей: імена, email, телефони й тексти, які ще не опубліковані,
   замасковано. Статуси, суми, параметри походу й дати лишаються — вони людину не ідентифікують. */

import type { AdminUserDto, ContactMessageDto, ReviewDto, TripRequestDto } from './admin.js';

const DOTS = '•••';
export const HIDDEN_TEXT = 'Текст приховано в демо-режимі';

/** «Ірина» → «І•••» */
export function maskName(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first + DOTS : DOTS;
}

/** «+380671234567» → «+380 •• ••• •• 67» */
export function maskPhone(phone: string | null): string | null {
  if (phone === null) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return DOTS;
  return `${phone.startsWith('+380') ? '+380 ' : ''}•• ••• •• ${digits.slice(-2)}`;
}

/** «olena@example.com» → «o•••@e•••.com» */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return DOTS;
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${email[0]}${DOTS}@${host[0] ?? ''}${DOTS}${tld}`;
}

/** Опублікований відгук і так видно на сайті; неопублікований — ні, тож ховаємо автора й текст */
export const maskReview = (review: ReviewDto): ReviewDto =>
  review.status === 'published' ? review : { ...review, name: maskName(review.name), text: HIDDEN_TEXT };

export const maskTripRequest = (request: TripRequestDto): TripRequestDto => ({
  ...request,
  name: maskName(request.name),
  email: maskEmail(request.email),
  phone: maskPhone(request.phone),
  comment: request.comment === null ? null : HIDDEN_TEXT
});

export const maskContactMessage = (message: ContactMessageDto): ContactMessageDto => ({
  ...message,
  name: maskName(message.name),
  email: maskEmail(message.email),
  phone: maskPhone(message.phone),
  message: HIDDEN_TEXT
});

export const maskUser = (user: AdminUserDto): AdminUserDto => ({ ...user, name: maskName(user.name), email: maskEmail(user.email) });
