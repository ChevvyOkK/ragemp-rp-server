import type { Migration } from 'kysely';

// Explicit registry instead of Kysely's FileMigrationProvider: no dynamic import() of file paths,
// so it behaves the same under tsx, in a bundle and with Windows paths.
// Kysely applies migrations in key order, so keys are prefixed with a sortable date.
export const migrations: Record<string, Migration> = {};
