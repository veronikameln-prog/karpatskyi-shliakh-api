# Карпатський шлях — API

REST API для туристичної платформи [«Карпатський шлях»](https://karpatskyi-shliakh.netlify.app): маршрути й регіони Карпат, відгуки, збережені походи й заявки.

> Статус: каталог, відгуки з премодерацією, конструктор походу, заявки, форма зв'язку, плани за посиланням, адмінка зі сповіщеннями в Telegram, акаунти («Мої походи», «Мої відгуки»), захист від дублів і опис API (OpenAPI).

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
| `npm run telegram:chat-id` | підказує `TELEGRAM_CHAT_ID`: чати, що писали боту |
| `npm run telegram:test` | пробне сповіщення в Telegram |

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
| POST | `/api/routes/:id/reviews` | новий відгук → на модерацію (`202`); з токеном акаунта — прив'язується до користувача й показується з позначкою `fromAccount` |
| GET | `/api/reviews/featured` | свіжі відгуки з оцінкою 4–5 для головної |
| POST | `/api/trips/quote` | розрахунок конструктора: рядки витрат, попередження, підібрані маршрути |
| POST | `/api/trips/requests` | заявка на похід (суму рахує сервер); з токеном акаунта — прив'язується до користувача, без нього — від гостя |
| POST | `/api/plans` | зберегти план → `{ id, share }` |
| GET | `/api/plans/:id` | відкрити збережений план |
| POST | `/api/contact` | повідомлення з форми «Напиши нам» |

### Акаунти (`/api/auth`)

| Метод | Адреса | Опис |
|---|---|---|
| POST | `/api/auth/register` | `{ name, email, password }` → `201 { token, user }`; email уже є — `409 EMAIL_TAKEN` |
| POST | `/api/auth/login` | `{ email, password }` → `{ token, user }`; помилка — `401` без підказки, що саме не так; заблокований акаунт (лише після правильного пароля) — `403 ACCOUNT_BLOCKED` |
| GET | `/api/auth/me` | профіль за `Authorization: Bearer <токен>` |
| GET | `/api/me/trips` | «Мої походи»: збережені походи, найновіші першими |
| POST | `/api/me/trips` | зберегти похід з конструктора (`title` необов'язковий); суму рахує сервер; до 50 походів |
| DELETE | `/api/me/trips/:id` | видалити свій похід (`204`); чужий чи неіснуючий — `404` |
| GET | `/api/me/reviews` | «Мої відгуки»: усі відгуки користувача зі статусом модерації |
| PATCH | `/api/me/reviews/:id` | змінити свій відгук `{ rating, text }`, поки він на перевірці чи відхилений → знову на перевірці; опублікований — `409 REVIEW_PUBLISHED` |
| DELETE | `/api/me/reviews/:id` | видалити свій відгук у будь-якому статусі (`204`); чужий — `404` |
| PATCH | `/api/me/profile` | змінити ім'я `{ name }` → `{ user }` |
| POST | `/api/me/password` | `{ currentPassword, newPassword }` → новий `{ token, user }`; старі токени (інші пристрої) перестають діяти; неправильний поточний пароль — `400 WRONG_PASSWORD` |
| DELETE | `/api/me` | видалити акаунт `{ password }` → `204`; збережені походи видаляються, відгуки й заявки лишаються без прив'язки до акаунта |

Пароль — щонайменше 8 символів, літера й цифра; зберігається лише хеш scrypt із сіллю. Токен живе 30 днів і підписаний
окремим ключем, похідним від `ADMIN_TOKEN_SECRET`, тож токен користувача не відкриває адмінку. Ліміти: 5 реєстрацій
на годину, 10 невдалих входів і 10 невдалих перевірок пароля (зміна пароля, видалення) за 15 хвилин з однієї адреси.
У токені є відбиток хешу пароля, тож після зміни пароля чи видалення акаунта старі токени недійсні. Токени заблокованого
акаунта теж перестають діяти одразу (`401`); відгук чи заявка з таким токеном (або з токеном видаленого акаунта)
приймаються як від гостя, без прив'язки до акаунта. Без `ADMIN_TOKEN_SECRET` акаунти вимкнені (`503`).

### Адмінка (`/api/admin`)

| Метод | Адреса | Опис |
|---|---|---|
| POST | `/api/admin/login` | пароль → токен на 8 годин (`Authorization: Bearer …`) |
| POST | `/api/admin/demo-login` | демо-токен на годину: лише перегляд, контакти знеособлено |
| GET | `/api/admin/summary` | скільки відгуків чекає перевірки, нових заявок і повідомлень, скільки акаунтів |
| GET | `/api/admin/users` | акаунти з лічильниками походів, відгуків і заявок і позначкою `blocked`; пошук `?q=` за ім'ям чи email, `?blocked=true\|false`; у демо — знеособлено |
| PATCH | `/api/admin/users/:id` | `{ blocked: true \| false }` → користувач; заблокований не може увійти, його токени одразу недійсні |
| DELETE | `/api/admin/users/:id` | видалити акаунт (`204`): як видалення самим користувачем — походи зникають, відгуки й заявки лишаються без прив'язки |
| GET / PATCH / DELETE | `/api/admin/reviews`, `/api/admin/reviews/:id` | модерація: `pending` → `published` / `rejected` |
| GET / PATCH | `/api/admin/requests`, `/api/admin/requests/:id` | заявки на похід: `new`, `in_progress`, `done`, `cancelled` |
| GET / PATCH | `/api/admin/messages`, `/api/admin/messages/:id` | повідомлення з форми, ті самі статуси |

Токен — підписаний HMAC-SHA256 рядок (без бази сесій); пароль порівнюється за сталий час; невдалі входи обмежено
5 спробами за 15 хвилин. Усі зміни (статуси, видалення, блокування акаунтів) — лише для справжнього адміна:
демо-токен отримує `403 DEMO_READ_ONLY`; неіснуючий запис — `404`. Без `ADMIN_PASSWORD` адмінка вимкнена (`503`). Сторінка адмінки — `admin.html` на сайті.

Про кожен новий відгук, заявку чи повідомлення сервер у фоні пише в Telegram (якщо задано `TELEGRAM_BOT_TOKEN` і `TELEGRAM_CHAT_ID`);
збій Telegram не заважає зберегти заявку.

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

**Опис API:** [`/api/openapi.json`](https://karpatskyi-shliakh-api.onrender.com/api/openapi.json) (OpenAPI 3.1). Тіла запитів
і параметри генеруються з тих самих Zod-схем, якими сервер перевіряє запити ([`src/openapi.ts`](src/openapi.ts)), а тест
перевіряє, що кожна описана адреса справді існує. Переглянути: [editor.swagger.io](https://editor.swagger.io) → File → Import URL.

**Захист від дублів:** POST-запити з заголовком `Idempotency-Key` (сайт генерує його для кожної відправки форми).
Повтор із тим самим ключем — подвійне натискання чи повтор після обриву мережі — не створює другу заявку чи відгук,
а повертає першу відповідь із заголовком `Idempotent-Replayed: true`. Той самий ключ з іншим тілом — `422`.
Ключі живуть у пам'яті процесу 24 години ([`src/middleware/idempotency.ts`](src/middleware/idempotency.ts)).

## Деплой (Render + Neon)

1. **Neon** — створити проєкт (регіон Frankfurt) і скопіювати рядок підключення з `?sslmode=require`.
2. **Render** → New → Blueprint → цей репозиторій. Render прочитає [`render.yaml`](render.yaml) і попросить `DATABASE_URL` — вставити рядок із Neon.
3. За бажанням — `ADMIN_PASSWORD` (щонайменше 12 символів) і `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` в Environment сервісу. `ADMIN_TOKEN_SECRET` Render генерує сам.
4. Під час старту сервер сам застосує міграції й додасть початкові дані (`npm run start:prod`).
5. Перевірка: `https://<адреса-сервісу>.onrender.com/api/health` → `{"status":"ok","db":"ok"}`.

Безкоштовний план Render «засинає» після 15 хвилин без запитів: перший запит після паузи може йти до хвилини.
Щоб цього не було, [`.github/workflows/keep-awake.yml`](.github/workflows/keep-awake.yml) кожні 10 хвилин стукає в
`/api/health`. Один сервіс без сну — це ~744 з 750 безкоштовних годин Render на місяць; після 60 днів без комітів GitHub
вимикає розклад (увімкнути: Actions → Keep API awake → Enable workflow).
CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) на кожен push проганяє типи, тести на PostgreSQL і збірку.
