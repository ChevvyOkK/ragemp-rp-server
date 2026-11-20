# RAGE MP RP-сервер (Node.js + TypeScript)

Портфолио-проект: ролевой сервер для [RAGE Multiplayer](https://rage.mp) с упором на серверную валидацию: клиенту не доверяем.

> Черновик. Полное описание систем, схемы архитектуры и БД появятся по мере готовности фаз.

## Стек

- **Сервер:** TypeScript, бандл esbuild → `server-files/packages/core/index.js`
- **Клиент:** TypeScript, бандл esbuild → `server-files/client_packages/index.js`
- **UI (CEF):** Vue 3 + Vite → `server-files/client_packages/cef/`
- **БД:** MariaDB + [Kysely](https://kysely.dev) (SQL-билдер, без ORM) + миграции Kysely
- **Redis:** ioredis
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
| `mysql2`  | 3.14.4 | с 3.14.5 типы пула несовместимы с `MysqlDialect` из Kysely 0.27                        |
| `ioredis` | ^5     | ioredis 6 требует Node 20+                                                             |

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

## Скрипты

| Команда             | Что делает                                          |
| ------------------- | --------------------------------------------------- |
| `npm run build`     | сервер + клиент (esbuild) и CEF (Vite)              |
| `npm run dev:cef`   | dev-сервер Vite для вёрстки UI в обычном браузере   |
| `npm run typecheck` | `tsc` для сервера и клиента, `vue-tsc` для CEF      |
| `npm run lint`      | ESLint                                              |
| `npm test`          | Vitest                                              |
| `npm run migrate`   | применить миграции (`migrate:down` откатывает одну) |
