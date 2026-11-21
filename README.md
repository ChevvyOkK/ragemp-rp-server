# RAGE MP RP-сервер (Node.js + TypeScript)

Портфолио-проект: ролевой сервер для [RAGE Multiplayer](https://rage.mp) с упором на серверную валидацию: клиенту не доверяем.

> Черновик. Полное описание систем, схемы архитектуры и БД появятся по мере готовности фаз.

## Системы

- **Auth:** регистрация и вход через CEF, bcrypt, лимит неудачных попыток в Redis, один онлайн на аккаунт. До входа игрок заморожен и находится в собственном dimension. Векторы атак и защита от них описаны в [docs/security.md](docs/security.md).
- **Character:** редактор персонажа (имя, пол, внешность с предпросмотром), спавн на сохранённой позиции, наличные и банк. Позиция и здоровье сохраняются каждые 5 минут, при выходе и при остановке сервера. Деньги пишутся в БД атомарно в момент изменения.
- **Inventory:** 20 слотов со стопками, использовать, выбросить, передать игроку рядом (клавиша I). Все операции — транзакции с блокировкой владельцев (`SELECT ... FOR UPDATE`) в порядке id. Защита от дюпа покрыта интеграционными тестами на настоящей MariaDB.
- **Job (курьер):** у точки выдачи у аэропорта клавиша E — заказ и скутер, три точки доставки по карте, оплата наличными в конце. Клиент сообщает только «я на месте». Дистанцию до точки, минимальное время на участок и сумму считает сервер.
- **Admin:** уровни доступа в БД, команды `/tp`, `/kick` (уровень 1), `/veh`, `/ban` (2), `/givemoney` (3). Каждое действие пишется в таблицу `admin_audit`; деньги и бан — в одной транзакции с аудитом.

## Стек

- **Сервер:** TypeScript, бандл esbuild → `server-files/packages/core/index.js`
- **Клиент:** TypeScript, бандл esbuild → `server-files/client_packages/index.js`
- **UI (CEF):** Vue 3 + Vite → `server-files/client_packages/cef/`
- **БД:** MariaDB + [Kysely](https://kysely.dev) (SQL-билдер, без ORM) + миграции Kysely
- **Redis:** хранит счётчики неудачных входов, потому что им нужно переживать переподключение и рестарт и истекать по TTL; rate limit событий живёт в памяти процесса (`Map`), так как он локален для соединения и проверяется на каждом событии
- **Качество:** ESLint, Prettier, Vitest, GitHub Actions

## Версия Node.js

Сервер RAGE MP 1.1 встраивает свой Node.js, и точная версия в открытой документации не указана; на форуме RAGE MP упоминается Node 14. Поэтому код рассчитан на **Node 14**:

- `target: ES2020` в `tsconfig.base.json` и `target: node14` в esbuild;
- `eslint-plugin-n` с `version: >=14.0.0` падает на API новее Node 14 в `src/server`;
- при старте сервер пишет в лог `process.version`, так что версию видно сразу после первого запуска.

Из-за этого часть зависимостей зафиксирована:

| Пакет     | Версия | Почему                                                                                 |
| --------- | ------ | -------------------------------------------------------------------------------------- |
| `kysely`  | 0.27.6 | последняя версия с `engines.node >= 14` (0.28 требует Node 18+, 0.29 требует Node 22+) |
| `ioredis` | ^5     | ioredis 6 требует Node 20+                                                             |

`npm audit` сообщает об уязвимостях Kysely 0.27 ([GHSA-8cpq-38p9-67gx](https://github.com/advisories/GHSA-8cpq-38p9-67gx), [GHSA-wmrf-hv6w-mr66](https://github.com/advisories/GHSA-wmrf-hv6w-mr66), [GHSA-pv5w-4p9q-p3v2](https://github.com/advisories/GHSA-pv5w-4p9q-p3v2)). Все они касаются `sql.lit()`, JSON-path билдеров и `Kysely<any>`; в проекте эти API не используются, все значения идут через параметры запроса. Исправления есть только в версиях, которым нужен Node 20+. Если сервер RAGE MP покажет в логе Node 20+, Kysely обновляется до актуальной версии без изменений в коде.

`mysql2` обновлён до последней версии ради исправлений безопасности. Его типы разошлись с Kysely 0.27, поэтому в `src/server/core/db.ts` стоит одно явное приведение типа с комментарием; рантайм-API совместим.

Для разработки (Vite, Vitest, ESLint) нужен Node.js **22.12+**.

## Запуск

1. Скачай серверные файлы RAGE MP по инструкции [Getting Started with Server](https://wiki.rage.mp/wiki/Getting_Started_with_Server) и положи их содержимое (`ragemp-server.exe` или `ragemp-server` на Linux, `bin/`, `conf.json`) в папку `server-files/` в корне репозитория. Бинарники в git не коммитятся.
2. Скопируй `.env.example` в `.env`.

```bash
docker compose up -d   # MariaDB, Redis, Adminer (http://localhost:8080)
npm i
npm run migrate
npm run build
npm run server
```

Тестовую базу `ragemp_test` создаёт скрипт из `docker/mariadb/` при первом создании тома MariaDB. Если том появился раньше, пересоздай его: `docker compose down -v && docker compose up -d` (данные dev-базы удалятся).

Первого администратора назначает владелец сервера прямо в БД (например, через Adminer на http://localhost:8080). Уровень применяется при следующем входе:

```sql
UPDATE accounts SET admin_level = 3 WHERE login = 'твой_логин';
```

## Скрипты

| Команда                    | Что делает                                                                       |
| -------------------------- | -------------------------------------------------------------------------------- |
| `npm run build`            | сервер + клиент (esbuild) и CEF (Vite)                                           |
| `npm run dev:cef`          | dev-сервер Vite для вёрстки UI в обычном браузере                                |
| `npm run typecheck`        | `tsc` для сервера и клиента, `vue-tsc` для CEF                                   |
| `npm run lint`             | ESLint                                                                           |
| `npm test`                 | юнит-тесты Vitest                                                                |
| `npm run test:integration` | интеграционные тесты на MariaDB и Redis из `docker compose` (база `ragemp_test`) |
| `npm run migrate`          | применить миграции (`migrate:down` откатывает одну)                              |
