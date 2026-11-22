import { hash, verify } from '@node-rs/argon2';

// docs/03 §6: argon2id, memory 64 MB, iterations 3, parallelism 1.
// algorithm 2 = Argon2id in @node-rs/argon2 (const enums cannot be imported under isolated modules).
const OPTIONS = { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1 } as const;

export function hashSecret(plain: string): Promise<string> {
  return hash(plain, OPTIONS);
}

export async function verifySecret(storedHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(storedHash, plain);
  } catch {
    return false; // a malformed hash must never throw into a login flow
  }
}
