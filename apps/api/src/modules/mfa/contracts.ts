import { z } from 'zod';
import { text } from '../../common/input.js';

const code = text().min(1).max(20);
const password = text().min(1).max(200);

export const enrollInput = z.strictObject({
  password,
  // Exigé pour un compte à rôle, remis par l'exploitant.
  enrollmentToken: text().min(20).max(100).optional(),
});
export const codeInput = z.strictObject({ code });
export const disableInput = z.strictObject({ password, code });

export const enrollmentOutput = z.strictObject({ secret: z.string(), otpauthUrl: z.string() });
export const recoveryOutput = z.strictObject({
  state: z.literal('authenticated'),
  csrfToken: z.string(),
  recoveryCodes: z.array(z.string()).length(10),
});
