import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@fanours/i18n';
import { ROLES } from '@fanours/domain';
import { z } from 'zod';
import { text } from '../../common/input.js';

const email = text().trim().toLowerCase().pipe(z.email().max(254));
const newPassword = text().min(12).max(200);
const password = text().min(1).max(200);
const token = text().min(20).max(100);

export const signUpInput = z.strictObject({
  email,
  password: newPassword,
  displayName: text().trim().min(1).max(120).optional(),
  locale: z.enum(SUPPORTED_LOCALES).default(DEFAULT_LOCALE),
});
export const signInInput = z.strictObject({ email, password });
export const emailInput = z.strictObject({ email });
export const verifyEmailInput = z.union([
  // Le mot de passe prouve que qui vérifie est qui s'est inscrit.
  z.strictObject({ token, password }),
  z.strictObject({ email, code: z.string().regex(/^\d{6}$/), password }),
]);
export const resetPasswordInput = z.strictObject({ token, password: newPassword });
export const changePasswordInput = z.strictObject({ currentPassword: password, newPassword });
export const sessionIdInput = z.uuid();

export type SignUpInput = z.infer<typeof signUpInput>;
export type VerifyEmailInput = z.infer<typeof verifyEmailInput>;

export const statusOutput = <S extends string>(status: S) =>
  z.strictObject({ status: z.literal(status) });

const state = z.enum(['authenticated', 'mfa_required', 'mfa_enrollment_required']);
export const sessionStartOutput = z.strictObject({ state, csrfToken: z.string() });

export const sessionOutput = z.strictObject({
  user: z.strictObject({
    id: z.uuid(),
    email: z.string(),
    displayName: z.string().nullable(),
    locale: z.string(),
    emailVerified: z.boolean(),
    mfaEnabled: z.boolean(),
  }),
  roles: z.array(z.enum(ROLES)),
  state,
  csrfToken: z.string(),
});

export const sessionListOutput = z.strictObject({
  sessions: z.array(
    z.strictObject({
      id: z.uuid(),
      createdAt: z.iso.datetime(),
      lastSeenAt: z.iso.datetime(),
      userAgent: z.string().nullable(),
      current: z.boolean(),
    }),
  ),
});
