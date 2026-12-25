import { isCurrencyCode } from '@fanours/pricing';
import { z } from 'zod';

/** La forme ici ; l'ouverture à la vente se vérifie en base (`assertCurrency`). */
export const currency = z.string().refine(isCurrencyCode);
