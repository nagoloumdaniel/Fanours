// Sonde de santé du worker, pour le conteneur ou le superviseur : sortie 1 sans battement.
import { parseEnv } from '@fanours/config';
import { Redis } from 'ioredis';
import { HEARTBEAT_KEY } from './worker.js';

const env = parseEnv(process.env);
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
redis.on('error', () => undefined);
const alive = await redis.exists(HEARTBEAT_KEY).catch(() => 0);
redis.disconnect();
process.exitCode = alive === 1 ? 0 : 1;
