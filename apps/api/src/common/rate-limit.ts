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
