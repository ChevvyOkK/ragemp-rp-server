import type { Generated } from 'kysely';

// Kysely table types: one interface per table, so every query is checked at compile time.
// Must be kept in sync with migrations/ by hand.

export interface AccountsTable {
  id: Generated<number>;
  login: string;
  password_hash: string;
  created_at: Generated<Date>;
  last_login_at: Date | null;
}

export interface Database {
  accounts: AccountsTable;
}
