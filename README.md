# Карпатський шлях — API

REST API для туристичної платформи [«Карпатський шлях»](https://karpatskyi-shliakh.netlify.app): маршрути й регіони Карпат, відгуки, збережені походи й заявки.

> Статус: етап 3 — каталог, відгуки з премодерацією, конструктор походу, заявки, форма зв'язку й плани за посиланням. Акаунти й адмінка — далі.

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
| `Plan` | план із конструктора за коротким посиланням `planner.html?plan=…` |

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
| `npm run start:prod` | для хостингу: міграції, початкові дані, запуск |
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
| GET | `/api/routes/:id/reviews` | відгуки маршруту по сторінках (`?page=1&limit=5`) і рейтинг |
| POST | `/api/routes/:id/reviews` | новий відгук → на модерацію (`202`) |
| GET | `/api/reviews/featured` | свіжі відгуки з оцінкою 4–5 для головної |
| POST | `/api/trips/quote` | розрахунок конструктора: рядки витрат, попередження, підібрані маршрути |
| POST | `/api/trips/requests` | заявка на похід (суму рахує сервер) |
| POST | `/api/plans` | зберегти план → `{ id, share }` |
| GET | `/api/plans/:id` | відкрити збережений план |
| POST | `/api/contact` | повідомлення з форми «Напиши нам» |

Форми захищені пасткою для ботів (поле `website`) і лімітом запитів з однієї IP (`429 TOO_MANY_REQUESTS`).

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

## Деплой (Render + Neon)

1. **Neon** — створити проєкт (регіон Frankfurt) і скопіювати рядок підключення з `?sslmode=require`.
2. **Render** → New → Blueprint → цей репозиторій. Render прочитає [`render.yaml`](render.yaml) і попросить `DATABASE_URL` — вставити рядок із Neon.
3. Під час старту сервер сам застосує міграції й додасть початкові дані (`npm run start:prod`).
4. Перевірка: `https://<адреса-сервісу>.onrender.com/api/health` → `{"status":"ok","db":"ok"}`.

Безкоштовний план Render «засинає» без запитів: перший запит після паузи може йти до хвилини.
CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) на кожен push проганяє типи, тести на PostgreSQL і збірку.
