import { z } from 'zod';

/** PostgreSQL refuse le caractère nul : le rejeter ici donne une erreur 400 propre. */
export const text = () => z.string().refine((value) => !value.includes('\u0000'), 'caractère nul');
