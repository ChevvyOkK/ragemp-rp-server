English · [Русский](README.ru.md)

# RAGE MP RP server

**A role-play server for GTA V on RAGE MP: the server does not trust the client, and money and items cannot be duplicated.**

[![CI](https://github.com/ChevvyOkK/ragemp-rp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/ChevvyOkK/ragemp-rp-server/actions/workflows/ci.yml)

A role-play server for [RAGE Multiplayer](https://rage.mp) (GTA V) on Node.js and TypeScript: MariaDB through the Kysely SQL builder, Redis, a Vue 3 interface in CEF. Stack: Node.js (14 target, 22 for development), TypeScript 5.9, MariaDB 11.4, Redis 7.4, RabbitMQ, Vue 3. License: MIT.

The main idea is that **the server does not trust the client.** Money, items, job pay, admin rights and punishment terms are decided and stored by the server. The client only sends intentions ("use slot 3", "I am in place"), and each of them passes a rate limit and a check of types and ranges. The protection of the economy against duplication and races is proven by tests on a real MariaDB.

## Summary

- **8 game systems:** login, character, inventory, courier job, bank, admin, jail, server-side anticheat.
- **Architecture `events → service → repository`.** The event layer is thin, the business logic does not depend on `mp` and is covered by unit tests, SQL lives in the repositories.
- **244 unit tests and 44 integration tests** on MariaDB 11.4, Redis 7.4 and RabbitMQ. They run in GitHub Actions on every push.
- **bcrypt off the main thread.** Password hashing runs in a pool of two worker threads and falls back to the main thread if the threads fail. The bottleneck was found by the [rp-loadtest](https://github.com/ChevvyOkK/rp-loadtest) load test: with bcrypt on the main thread the p95 of all gameplay calls was 190 ms, off it, less than 5 ms.
- **Money and items cannot be duplicated.** Parallel transfers, bank transfers and item use run in transactions with `SELECT ... FOR UPDATE`; the tests send dozens of requests at once and check that nothing appeared from nowhere.
- **Every dollar is traceable.** All balance changes are written to a journal, and the server regularly reconciles the journal with the balances.
- **Discord integration** through RabbitMQ: reports, anticheat alerts, account linking. The bot lives in a separate repository: [ragemp-discord-bridge](https://github.com/ChevvyOkK/ragemp-discord-bridge).

Attack vectors and defenses: [docs/security.md](docs/security.md) (in Russian). A walk through the decisions in the form "tech lead question, answer": [docs/interview-notes.md](docs/interview-notes.md) (in Russian).

## Contents

- [Features](#features)
- [Screens](#screens)
- [Architecture](#architecture)
- [Key decisions and protection](#key-decisions-and-protection)
- [Running](#running)
- [Tests](#tests)
- [Project layout](#project-layout)
- [Documentation](#documentation)
- [Related projects](#related-projects)
- [License](#license)

## Features

| System        | What it does                                                                                                | What is protected                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Auth**      | Registration and login in CEF, bcrypt, one online session per account                                       | Password brute force (limit in Redis), login enumeration by response time, double login, registration race |
| **Character** | Appearance editor with preview, spawn at the saved position, cash and bank                                  | The server decides starting money and position, the appearance draft is checked against a schema           |
| **Inventory** | 20 slots with stacks, drag & drop, use, drop, give to a nearby player                                       | Duplication with parallel requests, deadlock on opposite transfers, partial transfer                       |
| **Job**       | Courier: an order and a scooter at the pickup point, three addresses, payment at the end                    | The client only reports "I am in place"; the server computes distance, minimum time per leg and the amount |
| **Bank**      | ATMs, deposit, withdrawal, transfers by name (including offline), history                                   | Two simultaneous transfers, going negative, half a transfer, money "from nowhere"                          |
| **Admin**     | `/tp`, `/kick`, `/jail`, `/unjail` (level 1), `/veh`, `/ban` (2), `/givemoney` (3)                          | An audit of every action; money, ban and term are written in one transaction with the audit                |
| **Jail**      | The term runs only online, an escape returns the player to the cell                                         | Reconnecting does not reset the term, the timer cannot be sped up                                          |
| **Anticheat** | Teleport, speedhack, health above the maximum, reconciling the money journal with balances, abnormal income | Alerts in the database and to online admins, auto-kick only for impossible values                          |

## Screens

The interface is Vue 3 in CEF. The screenshots were taken in a browser (`npm run dev:cef`); in the game the screens lie over the scene with a transparent background.

| Login and registration                  | Character editor                             |
| --------------------------------------- | -------------------------------------------- |
| ![Login](docs/images/auth.png)          | ![Character editor](docs/images/creator.png) |
| **Inventory (drag & drop)**             | **Bank and transaction history**             |
| ![Inventory](docs/images/inventory.png) | ![Bank](docs/images/bank.png)                |

<!-- Gameplay GIFs: put them in docs/images/ and uncomment.
![Login and character creation](docs/images/gameplay-login.gif)
![Courier job](docs/images/gameplay-courier.gif)
![Item transfer and bank](docs/images/gameplay-economy.gif)
-->

## Architecture

The [ecosystem technical case](docs/ecosystem-case.md) (in Russian) describes the panel's permission boundaries, the exchange with Discord, the economy transactions and the conditions of the load experiment.

```mermaid
flowchart TB
  subgraph Player["Player's computer (not trusted)"]
    CEF["CEF · Vue 3<br/>screens"]
    Client["client_packages<br/>cameras, keys, bridge to CEF"]
    CEF <-->|"mp.trigger / browser.call"| Client
  end

  subgraph Server["Game server · packages/core"]
    Remote["core/remote.ts<br/>rate limit + argument checks"]
    Events["modules/*/*.events.ts<br/>glue to mp"]
    Services["modules/*/*.service.ts<br/>business logic without mp"]
    Repos["modules/*/*.repository.ts<br/>SQL through Kysely"]
    Timers["timers: anticheat 1 s,<br/>jail 1 s, save 5 min"]
    Remote --> Events --> Services --> Repos
    Timers --> Services
  end

  Client -->|"callRemote"| Remote
  Events -->|"player.call"| Client
  Repos --> DB[("MariaDB")]
  Services -->|"login attempt limit"| Redis[("Redis")]
  Services -->|"report, alert, admin, link"| MQ{{"RabbitMQ"}}
  MQ -->|"report.reply, link.confirmed"| Services
  MQ <--> Bot["Discord bot<br/>ragemp-discord-bridge"]
```

**Layer rules:**

- **`*.events.ts`** is the only place where `mp` exists. It reads the player's server-side state (position, session), calls the service and sends the result to the client. All client events are registered only through `onRemote()`, so forgetting the limit or the argument check is impossible.
- **`*.service.ts`** holds the game rules. It knows nothing about `mp` or SQL: dependencies come into the constructor as small interfaces (`AccountStore`, `InventoryStore`, ...), and so do time and randomness. So the logic is tested without the game and without a database.
- **`*.repository.ts`** is SQL. Transactions, locks and unique indexes live here.
- **`index.ts`** is the composition root: it creates everything explicitly and passes the dependencies. There is no DI container. Modules are connected by function calls, not by events: RAGE MP server events can also be triggered from the client.

### Discord integration

The server exchanges messages with the Discord bot ([ragemp-discord-bridge](https://github.com/ChevvyOkK/ragemp-discord-bridge)) through RabbitMQ. The message contract is in the bot's repository.

| Direction  | Messages                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Game → bot | `report.created` (`/report`), `alert.raised` (anticheat), `admin.action` (admin commands), `link.requested` (`/link`), `report.reply_undelivered` |
| Bot → game | `report.reply`, `report.closed`, `link.confirmed`                                                                                                 |

- The module [`modules/bridge/`](src/server/modules/bridge/): messages are built and validated by pure functions, and the connection with reconnect and a confirm channel is in `bridge.connection.ts`.
- The game works without the bot: if `AMQP_URL` is not set, the bridge is off; if RabbitMQ is unavailable, publishing returns `false` and does not affect the game.
- At-least-once delivery: the handlers are idempotent, and invalid messages go to `dead-letters`. What exactly the bot can do in the game is described in [docs/security.md](docs/security.md) (in Russian).

<details>
<summary>Database schema (ER diagram)</summary>

```mermaid
erDiagram
  accounts ||--o| characters : "one character"
  accounts ||--o{ bans : ""
  accounts ||--o{ admin_audit : "admin actions"
  characters ||--o{ inventory_items : "slots"
  characters ||--o{ money_transactions : "money journal"
  characters ||--o{ jail_sentences : "terms"
  characters ||--o{ anticheat_alerts : ""

  accounts {
    int id PK
    varchar login UK "case-insensitive"
    varchar discord_tag "after /link"
    char password_hash "bcrypt"
    tinyint admin_level
  }
  characters {
    int id PK
    int account_id FK,UK
    varchar first_name "UK together with last_name"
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
    int amount "signed"
    int balance_after
    varchar reason
    int counterparty_character_id FK
  }
  bans {
    int id PK
    int account_id FK
    varchar reason
    datetime expires_at "NULL = permanent"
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
    datetime released_at "NULL = active"
  }
  anticheat_alerts {
    int id PK
    int character_id FK
    varchar type
    json details
  }
```

</details>

## Key decisions and protection

### Why Kysely, not an ORM or raw SQL

I need control over the SQL: `SELECT ... FOR UPDATE`, conditional `UPDATE ... WHERE bank >= ?`, lock order, isolation level. An ORM hides exactly that. Raw SQL in strings is not checked by the compiler. Kysely is a thin builder: a query reads like SQL, all values go to the database as parameters, and table and column names are checked by TypeScript against the schema in `src/server/db/schema.ts`. Reporting queries (economy reconciliation) are written with the Kysely `sql` tag; this is plain SQL with no player data.

### Transactions and locks

- **One lock per character.** Any operation on money or inventory starts with `SELECT id FROM characters WHERE id IN (...) ORDER BY id FOR UPDATE`. The character row acts as a mutex for everything the character owns: an empty slot is the absence of a row, and a missing row cannot be locked.
- **Always in ascending id order.** Opposite transfers A→B and B→A wait for each other instead of hitting a deadlock.
- **READ COMMITTED for inventory.** In REPEATABLE READ a search with `FOR UPDATE` takes gap locks, and transfers between unrelated players could block each other at the border of their inventories.
- **Check and change in one statement.** `UPDATE characters SET bank = bank - ? WHERE id = ? AND bank >= ?`: nothing can slip in between "is there enough money" and "deduct".
- **Uniqueness by indexes, not by a `SELECT` before `INSERT`.** Login, character name, "one character per account": we catch `ER_DUP_ENTRY` and tell the errors apart by index name.

### Money journal

The balance answers "how much", the `money_transactions` journal answers "where from". Money can only be changed through `changeMoney()`, and in the same transaction it writes a row with the reason and the counterparty. So the sum of the journal always equals the balance, the anticheat checks this regularly, and any dollar is traceable to its source. The periodic position save does not touch money: otherwise a stale in-memory balance would overwrite a fresh transaction (a lost update).

### Cheat protection

Three levels, in detail in [docs/security.md](docs/security.md) (in Russian):

1. **Input.** `onRemote()`: a rate limit per player and event, an exact argument count, argument types and ranges. An invalid call is logged as a modified client, and the values are not written to the log, because they may contain a password.
2. **Rules.** The server itself decides amounts, items, distances and time; the client passes only an intention. The character id always comes from the server session.
3. **Observation.** What RAGE MP synchronizes from the client (position, health) is checked by the server once a second for physical impossibility, and the economy is checked by journal reconciliation.

### Redis and memory

Redis is needed where state must survive a reconnect or a restart and expire by TTL on its own: the counter of failed logins (otherwise brute force bypasses the limit with a reconnect). Event rate limits, sessions and active orders live in a process `Map`: a player is connected to exactly one process, the check runs on every event, and losing them on restart is harmless.

### Node.js version

RAGE MP 1.1 embeds its own Node, and its version is not documented anywhere; the RAGE MP forum mentions Node 14. So the code targets Node 14: `target: ES2020` in TypeScript, `node14` in esbuild, `eslint-plugin-n` fails on newer APIs, and the server writes `process.version` to the log at startup. Because of this, `kysely` is pinned to 0.27.6 (newer versions need Node 18-22) and `ioredis` to 5. `npm audit` reports vulnerabilities of Kysely 0.27 in `sql.lit()` and the JSON-path builders ([GHSA-8cpq-38p9-67gx](https://github.com/advisories/GHSA-8cpq-38p9-67gx), [GHSA-wmrf-hv6w-mr66](https://github.com/advisories/GHSA-wmrf-hv6w-mr66), [GHSA-pv5w-4p9q-p3v2](https://github.com/advisories/GHSA-pv5w-4p9q-p3v2)); these APIs are not used in the project. As soon as the log shows Node 20+, Kysely is updated with no code changes.

<details>
<summary>What I would do differently at high load (reasoning, not an implementation)</summary>

This is reasoning, not an implementation: the project deliberately has no microservices or brokers.

- **Several game servers.** Sessions and "account already online" are in process memory now. With several servers they move to Redis with a TTL and a heartbeat, otherwise one account could join two servers at once.
- **An event queue.** The audit, the anticheat alerts and the money journal are written synchronously in the game process. Under heavy load the heavy non-gameplay writes are better published to RabbitMQ or Kafka and handled by separate services: Discord notifications, analytics, a web panel.
- **Moving logic out into services.** The economy (bank, transfers, shops) can be moved into a separate service with an API: one source of truth for several game servers, a website and donations.
- **The database.** The money journal and the audit grow without limit: partitioning by month, archiving old partitions, a read replica for the panel and analytics. Replace the journal reconciliation with a comparison against `balance_after` of the last row (one row per character by index), and run the full reconciliation at night on the replica.
- **Sharding.** If one MariaDB becomes too small, shard by `account_id`: almost all player queries touch only that player's data. Transfers between shards are already a distributed transaction, so this is a last resort, not the first step.
- **Saving.** A batch of `UPDATE` for thousands of characters every 5 minutes is a load peak. It can be spread over time (each character at its own moment) or written as one `INSERT ... ON DUPLICATE KEY UPDATE` per batch.
- **Observability.** Metrics (Prometheus): event handling time, transaction duration, lock waits, rate limit and anticheat triggers.

</details>

## Running

1. Download the RAGE MP server files following [Getting Started with Server](https://wiki.rage.mp/wiki/Getting_Started_with_Server) and put the contents (`ragemp-server.exe` or `ragemp-server`, `bin/`, `conf.json`) into the `server-files/` folder in the repository root. The binaries are not committed to git.
2. Copy `.env.example` to `.env`.

```bash
docker compose up -d   # MariaDB, Redis, Adminer at http://localhost:8080
npm i
npm run migrate
npm run build
npm run server
```

The first administrator is assigned by the server owner directly in the database (for example, through Adminer). The level is applied at the next login:

```sql
UPDATE accounts SET admin_level = 3 WHERE login = 'your_login';
```

Development needs Node.js 22.12+ (Vite, Vitest, ESLint). The server itself runs on the Node embedded in RAGE MP (see "Node.js version" above).

## Tests

| Command                    | What it checks                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                 | 244 unit tests: service rules, validators, rate limit, the bridge, event-loop-level races                                        |
| `npm run test:integration` | 44 tests on MariaDB, Redis and RabbitMQ (`docker compose`, database `ragemp_test`): duplication, deadlock, journal, dead-letters |
| `npm run lint`             | ESLint, including a ban on Node APIs newer than 14 in server code                                                                |
| `npm run typecheck`        | `tsc` for the server and the client, `vue-tsc` for CEF                                                                           |

In CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) all of this runs on every push, with the integration tests on MariaDB, Redis and RabbitMQ service containers. Locally, the test database is created by a script from `docker/mariadb/` when the volume is first created; if the volume already existed, run `docker compose down -v`.

Examples of what is checked on a real database:

- 10 simultaneous transfers of one phone: exactly one succeeds;
- two transfers of $4000 from an account with $5000: exactly one succeeds;
- opposite item transfers and bank transfers A→B and B→A: no deadlock;
- 60 random parallel item transfers and 30 bank operations: the total of items and money does not change, and the journal matches the balance;
- money added by a manual `UPDATE` that bypasses the journal: the reconciliation finds it;
- an audit write failure in `/givemoney`: the money is rolled back with it.

## Project layout

<details>
<summary>Folder structure</summary>

```
src/
  server/
    core/          config, logger, db, redis, rate limit, onRemote, validators
    db/            Kysely schema, migrations, migration runner
    modules/
      auth/        login, registration, attempt limit in Redis
      character/   character, saving, money.ts: the only way to change a balance
      inventory/   slots, transfer, drag & drop
      jobs/        courier
      bank/        ATMs, transfers, history
      admin/       commands, audit, bans
      jail/        terms, timer, escape
      anticheat/   measurements, economy reconciliation, alerts
      bridge/      link to the Discord bot through RabbitMQ
  client/          RAGE MP client scripts
  cef/             Vue application
  shared/          event names, types and rules shared by the server, the client and the UI
tests/
  server/          unit tests of services and validators
  integration/     tests on MariaDB and Redis: races, transactions, indexes
docs/              security.md, interview-notes.md
```

</details>

## Documentation

- [docs/security.md](docs/security.md) (in Russian): which cheat vectors are closed, how exactly, and the known limitations.
- [docs/interview-notes.md](docs/interview-notes.md) (in Russian): 7 questions for each development phase with answers: event loop, transactions, indexes, races, distrust of the client.

## Related projects

- [ragemp-discord-bridge](https://github.com/ChevvyOkK/ragemp-discord-bridge): the Discord bot, the other end of the RabbitMQ bridge (reports, feeds, linking).
- [fivem-rp-economy](https://github.com/ChevvyOkK/fivem-rp-economy): the same economy protection idea (transactions, journal, tests on MariaDB) for FiveM.
- [menyoo-map-converter](https://github.com/ChevvyOkK/menyoo-map-converter): turns Menyoo maps into code for RAGE MP and FiveM.

## License

[MIT](LICENSE)
