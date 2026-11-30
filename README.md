# Карпатський шлях — API

REST API для туристичної платформи [«Карпатський шлях»](https://karpatskyi-shliakh.netlify.app): маршрути й регіони Карпат, відгуки, збережені походи й заявки.

> Статус: етап 2 — каталог (регіони, маршрути з пошуком, фільтрами й пагінацією, відгуки) працює, сайт локально бере дані з API. Конструктор, заявки й акаунти — далі.

## Стек

Node.js 22+ · TypeScript · Express 5 · PostgreSQL 17 · Prisma 6 · Zod · Helmet · Pino · тести `node:test` + Supertest · Docker Compose для локальної бази.

## Модель даних

| Таблиця | Що зберігає |
|---|---|
| `Region` | 5 гірських масивів: назва, сезон, старт, центр і контур на карті |
| `Route` | 12 маршрутів: складність, дні, відстань, набір висоти, опис, поради, фото, координати |
| `Review` | відгуки з модерацією (`pending` → `published` / `rejected`) |
| `User` | акаунти користувачів, ролі `user` / `admin` |
| `SavedTrip` | походи, збережені з конструктора («Мої походи») |
| `TripRequest` | заявки на похід із розрахованою на сервері сумою |
| `ContactMessage` | повідомлення з форми «Напиши нам» |

Схема — у [`prisma/schema.prisma`](prisma/schema.prisma), початкові дані — у [`prisma/data/data.json`](prisma/data/data.json).

## Запуск локально

Потрібні Node.js 22+ і Docker Desktop (запущений).

```bash
npm install
cp .env.example .env
npm run db:up        # PostgreSQL у Docker на порту 5434
npm run db:migrate   # таблиці
npm run db:seed      # 5 регіонів, 12 маршрутів, 6 відгуків
npm run dev          # http://localhost:3001/api/health
```

## Команди

| Команда | Що робить |
|---|---|
| `npm run dev` | сервер із перезапуском при змінах |
| `npm test` | автотести (окрема база `karpaty_test`) |
| `npm run typecheck` | перевірка типів |
| `npm run build` / `npm start` | збірка в `dist/` і запуск |
| `npm run db:studio` | перегляд бази в браузері (Prisma Studio) |

## API

| Метод | Адреса | Опис |
|---|---|---|
| GET | `/api/health` | стан сервера й бази |
| GET | `/api/catalog` | увесь каталог одним запитом у форматі `data.json` сайту |
| GET | `/api/routes` | маршрути: пошук, фільтри, сортування, пагінація |
| GET | `/api/routes/:id` | маршрут, його регіон, опубліковані відгуки й середній рейтинг |
| GET | `/api/regions` | регіони з кількістю маршрутів |
| GET | `/api/regions/:id` | регіон і його маршрути |
| GET | `/api/reviews` | опубліковані відгуки (`?route=hoverla&limit=20`) |

Параметри `GET /api/routes` (ті самі, що в адресі каталогу на сайті):

| Параметр | Значення | За замовчуванням |
|---|---|---|
| `q` | пошук за назвою, регіоном і стартом без урахування регістру й апострофів | — |
| `region` | slug регіону, напр. `gorgany` | `all` |
| `difficulty` | `easy`, `medium`, `hard` | `all` |
| `days` | `1` або `2-3` | `all` |
| `budget` | максимальна орієнтовна вартість з особи, грн | `0` (без обмеження) |
| `sort` | `popular`, `days`, `distance`, `peak` | `popular` |
| `page`, `limit` | сторінка (з 1) і розмір (1–50) | `1`, `9` |

Відповідь: `{ items, page, limit, total, totalPages }`. Неправильний параметр — `400 VALIDATION_ERROR` з поясненням у `fields`.

Відповіді каталогу кешуються на хвилину (`Cache-Control: max-age=60, stale-while-revalidate=300`).

Помилки мають єдиний формат: `{ "error": { "code": "…", "message": "…", "fields": { … } } }`.
