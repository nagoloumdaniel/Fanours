import argon2 from 'argon2';

// Argon2id, 64 Mio, 3 passes.
const OPTIONS: argon2.HashOptions & { raw?: false } = {
  type: argon2.argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
};

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, OPTIONS);
}

let decoy: Promise<string> | undefined;

/**
 * Sans empreinte (compte inconnu ou sans mot de passe), vérifie un leurre : le
 * temps de réponse ne révèle pas l'existence du compte.
 */
export async function verifyPassword(digest: string | null, plain: string): Promise<boolean> {
  decoy ??= hashPassword('fanours:decoy');
  try {
    const valid = await argon2.verify(digest ?? (await decoy), plain);
    return digest !== null && valid;
  } catch {
    return false;
  }
}
