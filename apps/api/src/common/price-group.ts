import { z } from 'zod';

/** Groupe tarifaire : attribué à une entreprise approuvée, visé par les règles de prix. */
export const priceGroup = z.string().regex(/^[a-z0-9-]{1,40}$/);
