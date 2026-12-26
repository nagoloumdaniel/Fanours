import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { ApiError } from './errors.js';

export const RATE_LIMITS = {
  login: { limit: 5, windowSeconds: 900 },
  loginIp: { limit: 30, windowSeconds: 900 },
  signup: { limit: 3, windowSeconds: 3600 },
  reset: { limit: 3, windowSeconds: 3600 },
  emailIp: { limit: 20, windowSeconds: 3600 },
  verify: { limit: 20, windowSeconds: 900 },
  mfa: { limit: 5, windowSeconds: 600 },
  catalog: { limit: 600, windowSeconds: 60 },
  // Le rendu serveur parle pour tous les visiteurs depuis une seule adresse.
  webServer: { limit: 6000, windowSeconds: 60 },
  search: { limit: 60, windowSeconds: 60 },
  coupon: { limit: 20, windowSeconds: 60 },
  cart: { limit: 120, windowSeconds: 60 },
  checkout: { limit: 30, windowSeconds: 60 },
  quoteRequest: { limit: 10, windowSeconds: 86_400 },
  contact: { limit: 5, windowSeconds: 3600 },
  contactEmail: { limit: 3, windowSeconds: 3600 },
  contactAll: { limit: 300, windowSeconds: 3600 },
  upload: { limit: 20, windowSeconds: 3600 },
  media: { limit: 200, windowSeconds: 86_400 },
  auditVerify: { limit: 5, windowSeconds: 600 },
  auditVerifyActor: { limit: 2, windowSeconds: 600 },
  admin: { limit: 300, windowSeconds: 60 },
  // Des agrégats sur toute la table des commandes : un seul compte ne doit pas vider le pool.
  analytics: { limit: 30, windowSeconds: 60 },
} as const;

export type RateRule = (typeof RATE_LIMITS)[keyof typeof RATE_LIMITS];

// Fenêtre glissante atomique. Renvoie 0 si accepté, sinon le délai en secondes.
const SCRIPT = `
local window = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000))
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], window)
return 0
`;

/** Lève `rate_limited`. Une panne de Redis fait échouer la requête, pas passer. */
export async function rateLimit(redis: Redis, key: string, rule: RateRule): Promise<void> {
  const retryAfter = (await redis.eval(
    SCRIPT,
    1,
    `ratelimit:${key}`,
    rule.limit,
    rule.windowSeconds * 1000,
    Date.now(),
    randomUUID(),
  )) as number;
  if (retryAfter > 0) throw new ApiError('rate_limited', retryAfter);
}

// Au-delà de 5 essais, un seul essai par créneau ; le délai double jusqu'à 60 s.
const ACCOUNT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
local tries = tonumber(redis.call('GET', KEYS[2]) or '0')
if tries >= 5 then
  local left = redis.call('PTTL', KEYS[3])
  if left > 0 then return math.ceil(left / 1000) end
  redis.call('SET', KEYS[3], 1, 'PX', math.min(2 ^ (tries - 4), 60) * 1000)
end
redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[2], 3600)
return -1
`;

const KNOWN_SECONDS = 30 * 24 * 60 * 60;

/**
 * Limite par compte, contre une attaque répartie sur beaucoup d'adresses. Pas de
 * verrou : le délai reste court, et une adresse d'où le titulaire s'est déjà
 * connecté n'est pas concernée, un tiers ne peut donc pas l'enfermer dehors.
 * Renvoie vrai si l'essai a été compté.
 */
export async function accountDelay(redis: Redis, account: string, ip: string): Promise<boolean> {
  const retryAfter = (await redis.eval(
    ACCOUNT_SCRIPT,
    3,
    `known:${account}:${ip}`,
    `tries:${account}`,
    `slot:${account}`,
  )) as number;
  if (retryAfter > 0) throw new ApiError('rate_limited', retryAfter);
  return retryAfter < 0;
}

/** Après un succès : l'essai ne compte pas et l'adresse devient connue. */
export async function rememberSource(
  redis: Redis,
  account: string,
  ip: string,
  counted = false,
): Promise<void> {
  if (counted) await redis.decr(`tries:${account}`);
  await redis.set(`known:${account}:${ip}`, '1', 'EX', KNOWN_SECONDS);
}
