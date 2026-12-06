[English](README.md) · Русский

<div align="center">

# RAGE MP RP-сервер

**Ролевой сервер для GTA V на RAGE MP: сервер не доверяет клиенту, деньги и предметы не дюпаются.**

[![CI](https://github.com/ChevvyOkK/ragemp-rp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/ChevvyOkK/ragemp-rp-server/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-14%20target%20%7C%2022%20dev-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)
![MariaDB](https://img.shields.io/badge/MariaDB-11.4-003545?logo=mariadb&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7.4-dc382d?logo=redis&logoColor=white)
![RabbitMQ](https://img.shields.io/badge/RabbitMQ-bridge-ff6600?logo=rabbitmq&logoColor=white)
![Vue](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

</div>

Ролевой сервер для [RAGE Multiplayer](https://rage.mp) (GTA V) на Node.js и TypeScript: MariaDB через SQL-билдер Kysely, Redis, интерфейс на Vue 3 в CEF.

Главная идея — **сервер не доверяет клиенту.** Деньги, предметы, оплата работы, права админа и сроки наказаний решает и хранит сервер. Клиент присылает только намерения («использовать слот 3», «я на месте»), и каждое из них проходит лимит частоты и проверку типов и диапазонов. Защита экономики от дюпа и гонок доказана тестами на настоящей MariaDB.

## Кратко

- **8 игровых систем:** вход, персонаж, инвентарь, работа курьера, банк, админка, тюрьма, серверный античит.
- **Архитектура `events → service → repository`.** Слой событий тонкий, бизнес-логика не зависит от `mp` и покрыта юнит-тестами, SQL живёт в репозиториях.
- **244 юнит-теста и 44 интеграционных** на MariaDB 11.4, Redis 7.4 и RabbitMQ. Гоняются в GitHub Actions на каждый пуш.
- **bcrypt вне основного потока.** Хеширование паролей идёт в пуле из двух worker threads, при сбое потоков возвращается в основной поток. Узкое место нашёл нагрузочный тест [rp-loadtest](https://github.com/ChevvyOkK/rp-loadtest): с bcrypt в основном потоке p95 всех игровых вызовов был 190 мс, вне его — меньше 5 мс.
- **Деньги и предметы не дюпаются.** Параллельные передачи, переводы и использование предметов идут в транзакциях с `SELECT ... FOR UPDATE`; тесты шлют десятки запросов одновременно и проверяют, что ничего не появилось из ниоткуда.
- **Каждый доллар прослеживается.** Все изменения баланса пишутся в журнал, и сервер регулярно сверяет журнал с балансами.
- **Связь с Discord** через RabbitMQ: репорты, алерты античита, привязка аккаунта. Бот живёт в отдельном репозитории: [ragemp-discord-bridge](https://github.com/ChevvyOkK/ragemp-discord-bridge).

Векторы атак и защита: [docs/security.md](docs/security.md). Разбор решений в формате «вопрос техлида — ответ»: [docs/interview-notes.md](docs/interview-notes.md).

## Содержание

- [Возможности](#возможности)
- [Экраны](#экраны)
- [Архитектура](#архитектура)
- [Ключевые решения и защита](#ключевые-решения-и-защита)
- [Запуск](#запуск)
- [Тесты](#тесты)
- [Структура проекта](#структура-проекта)
- [Документация](#документация)
- [Связанные проекты](#связанные-проекты)
- [Лицензия](#лицензия)

## Возможности

| Система       | Что умеет                                                                                       | Что защищено                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Auth**      | Регистрация и вход в CEF, bcrypt, один онлайн на аккаунт                                        | Перебор паролей (лимит в Redis), перебор логинов по времени ответа, двойной вход, гонка регистрации |
| **Character** | Редактор внешности с предпросмотром, спавн на сохранённой позиции, наличные и банк              | Стартовые деньги и позицию решает сервер, черновик внешности проверяется по схеме                   |
| **Inventory** | 20 слотов со стопками, drag & drop, использовать, выбросить, передать игроку рядом              | Дюп при параллельных запросах, deadlock при встречных передачах, частичная передача                 |
| **Job**       | Курьер: заказ и скутер у точки выдачи, три адреса, оплата в конце                               | Клиент сообщает только «я на месте»; дистанцию, минимальное время на участок и сумму считает сервер |
| **Bank**      | Банкоматы, пополнение, снятие, переводы по имени (в том числе офлайн), история                  | Два перевода одновременно, уход в минус, половина перевода, деньги «из ниоткуда»                    |
| **Admin**     | `/tp`, `/kick`, `/jail`, `/unjail` (уровень 1), `/veh`, `/ban` (2), `/givemoney` (3)            | Аудит каждого действия; деньги, бан и срок пишутся в одной транзакции с аудитом                     |
| **Jail**      | Срок идёт только онлайн, побег возвращает в камеру                                              | Перезаход не сбрасывает срок, таймер не ускорить                                                    |
| **Anticheat** | Телепорт, спидхак, здоровье выше максимума, сверка журнала денег с балансами, аномальные доходы | Алерты в БД и админам онлайн, автокик только за невозможные значения                                |

## Экраны

Интерфейс — Vue 3 в CEF. Скриншоты сняты в браузере (`npm run dev:cef`); в игре экраны лежат поверх сцены с прозрачным фоном.

| Вход и регистрация                      | Редактор персонажа                             |
| --------------------------------------- | ---------------------------------------------- |
| ![Вход](docs/images/auth.png)           | ![Редактор персонажа](docs/images/creator.png) |
| **Инвентарь (drag & drop)**             | **Банк и история операций**                    |
| ![Инвентарь](docs/images/inventory.png) | ![Банк](docs/images/bank.png)                  |

<!-- Игровые GIF: положить в docs/images/ и раскомментировать.
![Вход и создание персонажа](docs/images/gameplay-login.gif)
![Работа курьера](docs/images/gameplay-courier.gif)
![Передача предмета и банк](docs/images/gameplay-economy.gif)
-->

## Архитектура

[Технический кейс экосистемы](docs/ecosystem-case.md) описывает границы прав панели, обмен с Discord, транзакции экономики и условия нагрузочного эксперимента.

```mermaid
flowchart TB
  subgraph Player["Компьютер игрока (не доверяем)"]
    CEF["CEF · Vue 3<br/>экраны"]
    Client["client_packages<br/>камеры, клавиши, мост к CEF"]
    CEF <-->|"mp.trigger / browser.call"| Client
  end

  subgraph Server["Игровой сервер · packages/core"]
    Remote["core/remote.ts<br/>rate limit + проверка аргументов"]
    Events["modules/*/*.events.ts<br/>связка с mp"]
    Services["modules/*/*.service.ts<br/>бизнес-логика без mp"]
    Repos["modules/*/*.repository.ts<br/>SQL через Kysely"]
    Timers["таймеры: античит 1 с,<br/>тюрьма 1 с, сохранение 5 мин"]
    Remote --> Events --> Services --> Repos
    Timers --> Services
  end

  Client -->|"callRemote"| Remote
  Events -->|"player.call"| Client
  Repos --> DB[("MariaDB")]
  Services -->|"лимит попыток входа"| Redis[("Redis")]
  Services -->|"report, alert, admin, link"| MQ{{"RabbitMQ"}}
  MQ -->|"report.reply, link.confirmed"| Services
  MQ <--> Bot["Discord-бот<br/>ragemp-discord-bridge"]
```

**Правила слоёв:**

- **`*.events.ts`** — единственное место, где есть `mp`. Читает серверное состояние игрока (позицию, сессию), вызывает сервис и отправляет результат клиенту. Все события клиента регистрируются только через `onRemote()`, поэтому забыть лимит или проверку аргументов невозможно.
- **`*.service.ts`** — правила игры. Не знает про `mp` и SQL: зависимости приходят в конструктор как маленькие интерфейсы (`AccountStore`, `InventoryStore`…), время и случайность тоже. Поэтому логика тестируется без игры и без базы.
- **`*.repository.ts`** — SQL. Транзакции, блокировки и уникальные индексы живут здесь.
- **`index.ts`** — composition root: создаёт всё явно и передаёт зависимости. DI-контейнера нет. Модули связаны вызовами функций, а не событиями: серверные события RAGE MP можно вызвать и с клиента.

### Связь с Discord

Сервер обменивается сообщениями с Discord-ботом ([ragemp-discord-bridge](https://github.com/ChevvyOkK/ragemp-discord-bridge)) через RabbitMQ. Контракт сообщений лежит в репозитории бота.

| Направление | Сообщения                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Игра → бот  | `report.created` (`/report`), `alert.raised` (античит), `admin.action` (команды админов), `link.requested` (`/link`), `report.reply_undelivered` |
| Бот → игра  | `report.reply`, `report.closed`, `link.confirmed`                                                                                                |

- Модуль [`modules/bridge/`](src/server/modules/bridge/): сообщения собираются и проверяются чистыми функциями, подключение с переподключением и confirm-каналом вынесено в `bridge.connection.ts`.
- Игра работает и без бота: если `AMQP_URL` не задан, мост выключен; если RabbitMQ недоступен, публикация возвращает `false` и не влияет на игру.
- Доставка «хотя бы один раз»: обработчики идемпотентны, невалидные сообщения уходят в `dead-letters`. Что именно бот может сделать в игре, описано в [docs/security.md](docs/security.md).

<details>
<summary>Схема БД (ER-диаграмма)</summary>

```mermaid
erDiagram
  accounts ||--o| characters : "один персонаж"
  accounts ||--o{ bans : ""
  accounts ||--o{ admin_audit : "действия админа"
  characters ||--o{ inventory_items : "слоты"
  characters ||--o{ money_transactions : "журнал денег"
  characters ||--o{ jail_sentences : "сроки"
  characters ||--o{ anticheat_alerts : ""

  accounts {
    int id PK
    varchar login UK "регистронезависимый"
    varchar discord_tag "после /link"
    char password_hash "bcrypt"
    tinyint admin_level
  }
  characters {
    int id PK
    int account_id FK,UK
    varchar first_name "UK вместе с last_name"
    varchar last_name
    int cash "UNSIGNED"
    int bank "UNSIGNED"
    double pos_x
    tinyint health
  }
  inventory_items {
    int character_id PK,FK
    tinyint slot PK
    varchar item_key
    smallint quantity "CHECK > 0"
  }
  money_transactions {
    int id PK
    int character_id FK
    enum kind "cash | bank"
    int amount "со знаком"
    int balance_after
    varchar reason
    int counterparty_character_id FK
  }
  bans {
    int id PK
    int account_id FK
    varchar reason
    datetime expires_at "NULL = навсегда"
  }
  admin_audit {
    int id PK
    int admin_account_id FK
    varchar action
    int target_account_id FK
    json details
  }
  jail_sentences {
    int id PK
    int character_id FK
    int remaining_seconds
    datetime released_at "NULL = активен"
  }
  anticheat_alerts {
    int id PK
    int character_id FK
    varchar type
    json details
  }
```

</details>

## Ключевые решения и защита

### Почему Kysely, а не ORM или сырой SQL

Нужен контроль над SQL: `SELECT ... FOR UPDATE`, условные `UPDATE ... WHERE bank >= ?`, порядок блокировок, уровень изоляции. ORM прячет именно это. Сырой SQL в строках не проверяется компилятором. Kysely — тонкий билдер: запрос читается как SQL, все значения уходят в базу параметрами, а имена таблиц и колонок проверяет TypeScript по схеме из `src/server/db/schema.ts`. Отчётные запросы (сверка экономики) написаны тегом `sql` Kysely — это обычный SQL без данных от игроков.

### Транзакции и блокировки

- **Один замок на персонажа.** Любая операция с деньгами или инвентарём начинается с `SELECT id FROM characters WHERE id IN (...) ORDER BY id FOR UPDATE`. Строка персонажа служит мьютексом для всего, чем он владеет: пустой слот — это отсутствие строки, а её не заблокировать.
- **Всегда по возрастанию id.** Встречные передачи A→B и B→A ждут друг друга, а не попадают в deadlock.
- **READ COMMITTED для инвентаря.** В REPEATABLE READ поиск с `FOR UPDATE` ставит gap-локи, и передачи между несвязанными игроками могли бы блокировать друг друга на границе их инвентарей.
- **Проверка и изменение одним оператором.** `UPDATE characters SET bank = bank - ? WHERE id = ? AND bank >= ?`: между «хватает ли денег» и «списать» нечему вклиниться.
- **Уникальность — индексами, а не `SELECT` перед `INSERT`.** Логин, имя персонажа, «один персонаж на аккаунт»: ловим `ER_DUP_ENTRY` и различаем ошибки по имени индекса.

### Журнал денег

Баланс отвечает на вопрос «сколько», журнал `money_transactions` — на вопрос «откуда». Изменить деньги можно только через `changeMoney()`, а она в той же транзакции пишет строку с причиной и второй стороной. Поэтому сумма журнала всегда равна балансу, античит регулярно это сверяет, и любой доллар прослеживается до источника. Периодическое сохранение позиции деньги не трогает: иначе устаревший баланс из памяти перезаписал бы свежую транзакцию (lost update).

### Защита от читов

Три уровня, подробно — в [docs/security.md](docs/security.md):

1. **Вход.** `onRemote()`: лимит частоты на игрока и событие, точное число, типы и диапазоны аргументов. Невалидный вызов логируется как модифицированный клиент, причём значения не пишутся в лог — там может быть пароль.
2. **Правила.** Сервер сам решает суммы, предметы, дистанции и время; клиент передаёт только намерение. Id персонажа всегда берётся из серверной сессии.
3. **Наблюдение.** То, что RAGE MP синхронизирует с клиента (позиция, здоровье), сервер раз в секунду проверяет на физическую невозможность, а экономику — сверкой журнала.

### Redis и память

Redis нужен там, где состояние должно пережить переподключение или рестарт и само истекать по TTL: счётчик неудачных входов (иначе перебор обходится реконнектом). Rate limit событий, сессии и активные заказы живут в `Map` процесса: игрок подключён ровно к одному процессу, проверка идёт на каждом событии, а потеря при рестарте безвредна.

### Версия Node.js

RAGE MP 1.1 встраивает свой Node, и его версия нигде не задокументирована; на форуме RAGE MP упоминается Node 14. Поэтому код рассчитан на Node 14: `target: ES2020` в TypeScript, `node14` в esbuild, `eslint-plugin-n` падает на API новее, а сервер пишет `process.version` в лог при старте. Из-за этого `kysely` зафиксирован на 0.27.6 (новее требуют Node 18–22), `ioredis` — на 5. `npm audit` сообщает об уязвимостях Kysely 0.27 в `sql.lit()` и JSON-path билдерах ([GHSA-8cpq-38p9-67gx](https://github.com/advisories/GHSA-8cpq-38p9-67gx), [GHSA-wmrf-hv6w-mr66](https://github.com/advisories/GHSA-wmrf-hv6w-mr66), [GHSA-pv5w-4p9q-p3v2](https://github.com/advisories/GHSA-pv5w-4p9q-p3v2)); эти API в проекте не используются. Как только лог покажет Node 20+, Kysely обновляется без изменений в коде.

<details>
<summary>Что бы я сделал иначе на highload (рассуждение, не реализация)</summary>

Это рассуждение, а не реализация: в проекте сознательно нет микросервисов и брокеров.

- **Несколько игровых серверов.** Сессии и «аккаунт уже онлайн» сейчас в памяти процесса. С несколькими серверами они переезжают в Redis с TTL и heartbeat, иначе один аккаунт зайдёт на два сервера сразу.
- **Очередь событий.** Аудит, алерты античита и журнал денег пишутся синхронно в игровом процессе. При большой нагрузке тяжёлые неигровые записи лучше публиковать в RabbitMQ или Kafka и обрабатывать отдельными сервисами: Discord-уведомления, аналитика, веб-панель.
- **Вынос логики в сервисы.** Экономику (банк, переводы, магазины) можно вынести в отдельный сервис с API: один источник правды для нескольких игровых серверов, сайта и доната.
- **База.** Журнал денег и аудит растут бесконечно: партиционирование по месяцам, архивирование старых партиций, реплика для чтения под панель и аналитику. Сверку журнала заменить на сравнение с `balance_after` последней записи (одна строка на персонажа по индексу), а полную сверку гонять ночью на реплике.
- **Шардинг.** Если одной MariaDB станет мало, шардировать по `account_id`: почти все запросы игрока касаются только его данных. Переводы между шардами — уже распределённая транзакция, поэтому это крайний шаг, а не первый.
- **Сохранение.** Пачка `UPDATE` на тысячи персонажей раз в 5 минут — это пик нагрузки. Её можно размазать по времени (каждый персонаж в свой момент) или писать одним `INSERT ... ON DUPLICATE KEY UPDATE` на пачку.
- **Наблюдаемость.** Метрики (Prometheus): время обработки событий, длительность транзакций, ожидание блокировок, срабатывания rate limit и античита.

</details>

## Запуск

1. Скачай серверные файлы RAGE MP по инструкции [Getting Started with Server](https://wiki.rage.mp/wiki/Getting_Started_with_Server) и положи содержимое (`ragemp-server.exe` или `ragemp-server`, `bin/`, `conf.json`) в папку `server-files/` в корне репозитория. Бинарники в git не коммитятся.
2. Скопируй `.env.example` в `.env`.

```bash
docker compose up -d   # MariaDB, Redis, Adminer на http://localhost:8080
npm i
npm run migrate
npm run build
npm run server
```

Первого администратора назначает владелец сервера прямо в БД (например, через Adminer). Уровень применяется при следующем входе:

```sql
UPDATE accounts SET admin_level = 3 WHERE login = 'твой_логин';
```

Для разработки нужен Node.js 22.12+ (Vite, Vitest, ESLint). Сам сервер работает на Node, встроенном в RAGE MP (см. «Версия Node.js» выше).

## Тесты

| Команда                    | Что проверяет                                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm test`                 | 244 юнит-теста: правила сервисов, валидаторы, rate limit, мост, гонки на уровне event loop                        |
| `npm run test:integration` | 44 теста на MariaDB, Redis и RabbitMQ (`docker compose`, база `ragemp_test`): дюп, deadlock, журнал, dead-letters |
| `npm run lint`             | ESLint, в том числе запрет API Node новее 14 в серверном коде                                                     |
| `npm run typecheck`        | `tsc` для сервера и клиента, `vue-tsc` для CEF                                                                    |

В CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) всё это идёт на каждый пуш, интеграционные тесты — на service-контейнерах MariaDB, Redis и RabbitMQ. Тестовую базу локально создаёт скрипт из `docker/mariadb/` при первом создании тома; если том был раньше, выполни `docker compose down -v`.

Примеры того, что проверяется на настоящей базе:

- 10 одновременных передач одного телефона → ровно одна успешна;
- два перевода по $4000 со счёта в $5000 → ровно один успешен;
- встречные передачи и переводы A→B и B→A → без deadlock;
- 60 случайных параллельных передач и 30 банковских операций → сумма предметов и денег не меняется, журнал сходится с балансом;
- деньги, добавленные ручным `UPDATE` в обход журнала → сверка их находит;
- сбой записи аудита у `/givemoney` → деньги откатываются вместе с ним.

## Структура проекта

<details>
<summary>Структура папок</summary>

```
src/
  server/
    core/          config, logger, db, redis, rate limit, onRemote, валидаторы
    db/            схема Kysely, миграции, раннер миграций
    modules/
      auth/        вход, регистрация, лимит попыток в Redis
      character/   персонаж, сохранение, money.ts — единственный способ изменить баланс
      inventory/   слоты, передача, drag & drop
      jobs/        курьер
      bank/        банкоматы, переводы, история
      admin/       команды, аудит, баны
      jail/        сроки, таймер, побег
      anticheat/   замеры, сверка экономики, алерты
      bridge/      связь с Discord-ботом через RabbitMQ
  client/          клиентские скрипты RAGE MP
  cef/             Vue-приложение
  shared/          имена событий, типы и правила, общие для сервера, клиента и UI
tests/
  server/          юнит-тесты сервисов и валидаторов
  integration/     тесты на MariaDB и Redis: гонки, транзакции, индексы
docs/              security.md, interview-notes.md
```

</details>

## Документация

- [docs/security.md](docs/security.md) — какие векторы читов закрыты, как именно, и известные ограничения.
- [docs/interview-notes.md](docs/interview-notes.md) — по 7 вопросов к каждой фазе разработки с ответами: event loop, транзакции, индексы, гонки, недоверие к клиенту.

## Связанные проекты

- [ragemp-discord-bridge](https://github.com/ChevvyOkK/ragemp-discord-bridge): Discord-бот, второй конец RabbitMQ-моста (репорты, ленты, привязка).
- [fivem-rp-economy](https://github.com/ChevvyOkK/fivem-rp-economy): та же идея защиты экономики (транзакции, журнал, тесты на MariaDB) для FiveM.
- [menyoo-map-converter](https://github.com/ChevvyOkK/menyoo-map-converter): превращает карты Menyoo в код для RAGE MP и FiveM.

## Лицензия

[MIT](LICENSE)
