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

export interface CharactersTable {
  id: Generated<number>;
  account_id: number;
  first_name: string;
  last_name: string;
  gender: 'male' | 'female';
  father: number;
  mother: number;
  similarity: number;
  skin_tone: number;
  hair: number;
  hair_color: number;
  eye_color: number;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  heading: number;
  health: number;
  cash: number;
  bank: number;
  created_at: Generated<Date>;
}

export interface InventoryItemsTable {
  character_id: number;
  slot: number;
  item_key: string;
  quantity: number;
}

export interface Database {
  accounts: AccountsTable;
  characters: CharactersTable;
  inventory_items: InventoryItemsTable;
}
