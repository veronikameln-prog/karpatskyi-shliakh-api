/* Опис API у форматі OpenAPI 3.1: GET /api/openapi.json.
   Тіла запитів і параметри генеруються з тих самих Zod-схем, якими сервер перевіряє запити,
   тож опис не може розійтися з реальною перевіркою. Відкрити зручно в https://editor.swagger.io
   (File → Import URL → https://karpatskyi-shliakh-api.onrender.com/api/openapi.json). */

import { z } from 'zod';
import { LIMITS } from './domain/planner.js';
import { LoginInput, RequestStatusUpdate, RequestsAdminQuery, ReviewStatusUpdate, ReviewsAdminQuery, UserBlockUpdate, UsersAdminQuery } from './schemas/admin.js';
import { ChangePasswordBody, DeleteAccountBody, LoginBody, PasswordResetConfirmBody, PasswordResetRequestBody, ProfileBody, RegisterBody } from './schemas/auth.js';
import { ReviewsQuery, RoutesQuery } from './schemas/catalog.js';
import { FeaturedQuery, ReviewBody, RouteReviewsQuery, EditReviewBody } from './schemas/reviews.js';
import { ContactBody, RenameTripBody, SaveTripBody, TripParams, TripRequestBody } from './schemas/trip.js';

type JsonSchema = Record<string, unknown>;

/** JSON Schema того, що приймає сервер (вхід до перетворень Zod) */
function schemaOf(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema & { properties?: Record<string, JsonSchema> };
  delete json.$schema;
  // Дні й люди перевіряє власна функція (приймає і число, і рядок з поля форми) — описуємо їх вручну
  for (const field of ['days', 'people'] as const) {
    if (json.properties?.[field]) json.properties[field] = { type: 'integer', minimum: LIMITS[field].min, maximum: LIMITS[field].max };
  }
  return json;
}

const body = (schema: z.ZodType) => ({ required: true, content: { 'application/json': { schema: schemaOf(schema) } } });

function queryParams(schema: z.ZodType) {
  const { properties = {}, required = [] } = schemaOf(schema) as { properties?: Record<string, JsonSchema>; required?: string[] };
  return Object.entries(properties).map(([name, propertySchema]) => ({ name, in: 'query', required: required.includes(name), schema: propertySchema }));
}

const pathParam = (name: string, schema: JsonSchema, description: string) => ({ name, in: 'path', required: true, description, schema });
const slugParam = (description: string) => pathParam('id', { type: 'string', pattern: '^[a-z0-9-]{1,60}$' }, description);
const idParam = (description: string) => pathParam('id', { type: 'integer', minimum: 1 }, description);

const idempotencyHeader = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description: 'Випадковий ключ відправки (8–100 символів). Повтор із тим самим ключем повертає першу відповідь (Idempotent-Replayed: true), а не створює дубль. Той самий ключ з іншим тілом — 422; поки перший такий запит ще виконується (понад 10 с) — 409 IDEMPOTENCY_REQUEST_IN_PROGRESS.',
  schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,100}$' }
};

const error = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
const ok = (description: string) => ({ description, content: { 'application/json': { schema: { type: 'object' } } } });
const common = { '400': error('Помилка перевірки: error.fields — пояснення біля полів'), '429': error('Забагато запитів') };

const user = [{ userToken: [] }];
const optionalUser = [{}, { userToken: [] }];
const adminOnly = [{ adminToken: [] }];

export function openApiDocument(version: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Карпатський шлях — API',
      version,
      description: 'REST API туристичної платформи «Карпатський шлях»: каталог маршрутів, відгуки з премодерацією, конструктор походу, заявки, акаунти й адмінка. Усі повідомлення — українською.'
    },
    servers: [{ url: 'https://karpatskyi-shliakh-api.onrender.com' }, { url: 'http://localhost:3001' }],
    tags: [
      { name: 'Каталог' },
      { name: 'Відгуки' },
      { name: 'Конструктор' },
      { name: 'Зв\'язок' },
      { name: 'Акаунт' },
      { name: 'Адмінка' }
    ],
    paths: {
      '/api/health': { get: { tags: ['Каталог'], summary: 'Стан сервера й бази', responses: { '200': ok('{ status: ok, db: ok }'), '503': ok('{ status: degraded, db: unavailable } — база недоступна') } } },
      '/api/openapi.json': { get: { tags: ['Каталог'], summary: 'Цей опис API', responses: { '200': ok('Документ OpenAPI') } } },
      '/api/catalog': { get: { tags: ['Каталог'], summary: 'Увесь каталог одним запитом (формат data.json сайту)', responses: { '200': ok('Регіони, маршрути й відгуки') } } },
      '/api/regions': { get: { tags: ['Каталог'], summary: 'Регіони з кількістю маршрутів', responses: { '200': ok('Список регіонів') } } },
      '/api/regions/{id}': { get: { tags: ['Каталог'], summary: 'Регіон і його маршрути', parameters: [slugParam('Ідентифікатор регіону, напр. chornohora')], responses: { '200': ok('Регіон'), '404': error('Регіону немає') } } },
      '/api/routes': { get: { tags: ['Каталог'], summary: 'Маршрути: пошук, фільтри, сортування, пагінація', parameters: queryParams(RoutesQuery), responses: { '200': ok('Сторінка маршрутів'), ...common } } },
      '/api/routes/{id}': { get: { tags: ['Каталог'], summary: 'Маршрут з регіоном, відгуками й рейтингом', parameters: [slugParam('Ідентифікатор маршруту, напр. hoverla')], responses: { '200': ok('Маршрут'), '404': error('Маршруту немає') } } },
      '/api/reviews': { get: { tags: ['Відгуки'], summary: 'Опубліковані відгуки', parameters: queryParams(ReviewsQuery), responses: { '200': ok('Відгуки'), ...common } } },
      '/api/reviews/featured': { get: { tags: ['Відгуки'], summary: 'Свіжі відгуки з оцінкою 4–5 для головної', parameters: queryParams(FeaturedQuery), responses: { '200': ok('Відгуки') } } },
      '/api/routes/{id}/reviews': {
        get: { tags: ['Відгуки'], summary: 'Відгуки маршруту по сторінках і рейтинг', parameters: [slugParam('Маршрут'), ...queryParams(RouteReviewsQuery)], responses: { '200': ok('Сторінка відгуків'), '404': error('Маршруту немає') } },
        post: {
          tags: ['Відгуки'],
          summary: 'Новий відгук → на модерацію',
          description: 'З токеном акаунта відгук прив\'язується до користувача (fromAccount: true). Недійсний токен не заважає — відгук приймається як від гостя.',
          security: optionalUser,
          parameters: [slugParam('Маршрут'), idempotencyHeader],
          requestBody: body(ReviewBody),
          responses: { '202': ok('Прийнято на перевірку'), '404': error('Маршруту немає'), ...common }
        }
      },
      '/api/trips/quote': { post: { tags: ['Конструктор'], summary: 'Розрахунок походу: витрати, попередження, маршрути', requestBody: body(TripParams), responses: { '200': ok('Розрахунок'), ...common } } },
      '/api/trips/requests': {
        post: {
          tags: ['Конструктор'],
          summary: 'Заявка на похід (суму рахує сервер)',
          description: 'З токеном акаунта заявка прив\'язується до користувача; без нього — від гостя.',
          security: optionalUser,
          parameters: [idempotencyHeader],
          requestBody: body(TripRequestBody),
          responses: { '201': ok('Заявку прийнято'), ...common }
        }
      },
      '/api/plans': { post: { tags: ['Конструктор'], summary: 'Зберегти план і отримати коротке посилання', parameters: [idempotencyHeader], requestBody: body(TripParams), responses: { '201': ok('План: { id, share, … }'), ...common } } },
      '/api/plans/{id}': { get: { tags: ['Конструктор'], summary: 'Відкрити збережений план', parameters: [pathParam('id', { type: 'string', pattern: '^[0-9A-Za-z]{8}$' }, 'Код плану')], responses: { '200': ok('План'), '404': error('Плану немає') } } },
      '/api/contact': { post: { tags: ['Зв\'язок'], summary: 'Повідомлення з форми «Напиши нам»', parameters: [idempotencyHeader], requestBody: body(ContactBody), responses: { '201': ok('Повідомлення прийнято'), ...common } } },

      '/api/auth/register': { post: { tags: ['Акаунт'], summary: 'Реєстрація → токен на 30 днів', requestBody: body(RegisterBody), responses: { '201': ok('{ token, user }'), '409': error('Email уже зареєстровано'), ...common } } },
      '/api/auth/login': { post: { tags: ['Акаунт'], summary: 'Вхід → токен на 30 днів', requestBody: body(LoginBody), responses: { '200': ok('{ token, user }'), '401': error('Неправильний email або пароль'), '403': error('Акаунт заблоковано (ACCOUNT_BLOCKED)'), ...common } } },
      '/api/auth/password-reset': { post: { tags: ['Акаунт'], summary: 'Забули пароль: лист з одноразовим посиланням на 1 годину. Відповідь однакова, є такий акаунт чи ні', requestBody: body(PasswordResetRequestBody), responses: { '202': ok('{ message }'), '503': error('Пошту не налаштовано на сервері'), ...common } } },
      '/api/auth/password-reset/confirm': { post: { tags: ['Акаунт'], summary: 'Новий пароль за токеном із листа → { token, user }; старі входи на всіх пристроях скидаються', requestBody: body(PasswordResetConfirmBody), responses: { '200': ok('{ token, user }'), ...common, '400': error('Посилання недійсне, застаріле чи вже використане (INVALID_RESET_TOKEN) або слабкий пароль'), '403': error('Акаунт заблоковано'), '503': error('Пошту не налаштовано на сервері') } } },
      '/api/auth/me': { get: { tags: ['Акаунт'], summary: 'Профіль', security: user, responses: { '200': ok('{ user }'), '401': error('Потрібен вхід') } } },
      '/api/me': { delete: { tags: ['Акаунт'], summary: 'Видалити акаунт (з паролем): походи видаляються, відгуки й заявки лишаються без прив\'язки', security: user, requestBody: body(DeleteAccountBody), responses: { '204': { description: 'Акаунт видалено' }, '400': error('Неправильний пароль'), '401': error('Потрібен вхід'), '429': error('Забагато невдалих спроб') } } },
      '/api/me/profile': { patch: { tags: ['Акаунт'], summary: 'Змінити ім\'я', security: user, requestBody: body(ProfileBody), responses: { '200': ok('{ user }'), '401': error('Потрібен вхід'), ...common } } },
      '/api/me/password': { post: { tags: ['Акаунт'], summary: 'Змінити пароль → новий токен; старі токени на інших пристроях перестають діяти', security: user, requestBody: body(ChangePasswordBody), responses: { '200': ok('{ token, user }'), '400': error('Неправильний поточний пароль або слабкий новий'), '401': error('Потрібен вхід'), '429': error('Забагато невдалих спроб') } } },
      '/api/me/trips': {
        get: { tags: ['Акаунт'], summary: '«Мої походи»', security: user, responses: { '200': ok('{ items, limit }'), '401': error('Потрібен вхід') } },
        post: { tags: ['Акаунт'], summary: 'Зберегти похід в акаунт (до 50)', security: user, parameters: [idempotencyHeader], requestBody: body(SaveTripBody), responses: { '201': ok('Збережений похід'), '401': error('Потрібен вхід'), '409': error('Досягнуто ліміту походів'), ...common } }
      },
      '/api/me/trips/{id}': {
        patch: { tags: ['Акаунт'], summary: 'Перейменувати свій похід (порожня назва чи null прибирає назву)', security: user, parameters: [idParam('Похід')], requestBody: body(RenameTripBody), responses: { '200': ok('Збережений похід з новою назвою'), '400': error('Помилки полів'), '401': error('Потрібен вхід'), '404': error('Похід не знайдено (зокрема чужий)') } },
        delete: { tags: ['Акаунт'], summary: 'Видалити свій похід', security: user, parameters: [idParam('Похід')], responses: { '204': { description: 'Видалено' }, '401': error('Потрібен вхід'), '404': error('Похід не знайдено (зокрема чужий)') } }
      },
      '/api/me/reviews': { get: { tags: ['Акаунт'], summary: '«Мої відгуки» зі статусом модерації', security: user, responses: { '200': ok('{ items }'), '401': error('Потрібен вхід') } } },
      '/api/me/reviews/{id}': {
        patch: { tags: ['Акаунт'], summary: 'Змінити свій відгук (оцінка й текст) — він знову йде на перевірку', security: user, parameters: [idParam('Відгук')], requestBody: body(EditReviewBody), responses: { '200': ok('Відгук зі статусом pending'), '400': error('Помилки полів'), '404': error('Відгук не знайдено (зокрема чужий)'), '409': error('Опублікований відгук можна лише видалити') } },
        delete: { tags: ['Акаунт'], summary: 'Видалити свій відгук', security: user, parameters: [idParam('Відгук')], responses: { '204': { description: 'Видалено' }, '404': error('Відгук не знайдено (зокрема чужий)') } }
      },

      '/api/admin/login': { post: { tags: ['Адмінка'], summary: 'Вхід адміністратора → токен на 8 годин', requestBody: body(LoginInput), responses: { '200': ok('{ token, role, expiresAt }'), '401': error('Неправильний пароль'), '429': error('Забагато спроб') } } },
      '/api/admin/demo-login': { post: { tags: ['Адмінка'], summary: 'Демо-вхід: лише перегляд, контакти знеособлено', responses: { '200': ok('{ token, role: demo }') } } },
      '/api/admin/summary': { get: { tags: ['Адмінка'], summary: 'Скільки чекає уваги', security: adminOnly, responses: { '200': ok('Лічильники'), '401': error('Потрібен вхід') } } },
      '/api/admin/reviews': { get: { tags: ['Адмінка'], summary: 'Відгуки для модерації', security: adminOnly, parameters: queryParams(ReviewsAdminQuery), responses: { '200': ok('Сторінка відгуків'), '401': error('Потрібен вхід') } } },
      '/api/admin/reviews/{id}': {
        patch: { tags: ['Адмінка'], summary: 'Схвалити чи відхилити відгук', security: adminOnly, parameters: [idParam('Відгук')], requestBody: body(ReviewStatusUpdate), responses: { '200': ok('Відгук'), '403': error('Демо-режим'), '404': error('Відгуку немає'), '409': error('Автор змінив відгук після того, як його відкрив модератор') } },
        delete: { tags: ['Адмінка'], summary: 'Видалити відгук', security: adminOnly, parameters: [idParam('Відгук')], responses: { '204': { description: 'Видалено' }, '403': error('Демо-режим'), '404': error('Відгуку немає') } }
      },
      '/api/admin/requests': { get: { tags: ['Адмінка'], summary: 'Заявки на похід', security: adminOnly, parameters: queryParams(RequestsAdminQuery), responses: { '200': ok('Сторінка заявок'), '401': error('Потрібен вхід') } } },
      '/api/admin/requests/{id}': { patch: { tags: ['Адмінка'], summary: 'Змінити статус заявки', security: adminOnly, parameters: [idParam('Заявка')], requestBody: body(RequestStatusUpdate), responses: { '200': ok('Заявка'), '403': error('Демо-режим'), '404': error('Заявки немає') } } },
      '/api/admin/users': { get: { tags: ['Адмінка'], summary: 'Акаунти користувачів з кількістю походів, відгуків і заявок і позначкою blocked (без паролів)', security: adminOnly, parameters: queryParams(UsersAdminQuery), responses: { '200': ok('Сторінка користувачів'), '401': error('Потрібен вхід') } } },
      '/api/admin/users/{id}': {
        patch: { tags: ['Адмінка'], summary: 'Заблокувати чи розблокувати акаунт: заблокований не може увійти, його токени одразу перестають діяти', security: adminOnly, parameters: [idParam('Користувач')], requestBody: body(UserBlockUpdate), responses: { '200': ok('Користувач'), '400': error('Помилки полів'), '403': error('Демо-режим'), '404': error('Користувача немає') } },
        delete: { tags: ['Адмінка'], summary: 'Видалити акаунт: походи видаляються, відгуки й заявки лишаються без прив\'язки', security: adminOnly, parameters: [idParam('Користувач')], responses: { '204': { description: 'Видалено' }, '403': error('Демо-режим'), '404': error('Користувача немає') } }
      },
      '/api/admin/messages': { get: { tags: ['Адмінка'], summary: 'Повідомлення з форми', security: adminOnly, parameters: queryParams(RequestsAdminQuery), responses: { '200': ok('Сторінка повідомлень'), '401': error('Потрібен вхід') } } },
      '/api/admin/messages/{id}': { patch: { tags: ['Адмінка'], summary: 'Змінити статус повідомлення', security: adminOnly, parameters: [idParam('Повідомлення')], requestBody: body(RequestStatusUpdate), responses: { '200': ok('Повідомлення'), '403': error('Демо-режим'), '404': error('Повідомлення немає') } } }
    },
    components: {
      securitySchemes: {
        userToken: { type: 'http', scheme: 'bearer', description: 'Токен акаунта з /api/auth/register або /api/auth/login' },
        adminToken: { type: 'http', scheme: 'bearer', description: 'Токен з /api/admin/login або /api/admin/demo-login' }
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', examples: ['VALIDATION_ERROR'] },
                message: { type: 'string', examples: ['Перевір поля форми.'] },
                fields: { type: 'object', additionalProperties: { type: 'string' }, examples: [{ email: 'Перевір email: він має виглядати як name@example.com.' }] }
              }
            }
          }
        }
      }
    }
  };
}
