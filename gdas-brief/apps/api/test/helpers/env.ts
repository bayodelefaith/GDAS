import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';

/** The repo's `.env.example`, parsed. It must always be a valid development configuration. */
export function exampleEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string> {
  const file = resolve(__dirname, '../../../../.env.example');
  const base = parse(readFileSync(file));
  const merged: Record<string, string | undefined> = { ...base, ...overrides };
  return Object.fromEntries(
    Object.entries(merged).filter((e): e is [string, string] => e[1] !== undefined),
  );
}
