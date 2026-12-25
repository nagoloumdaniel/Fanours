import type { CookieOptions, Response } from 'express';
import { isSecureCookie, type AppConfig } from '../../common/config.js';

export function sessionCookieName(config: AppConfig): string {
  // __Host- exige Secure, Path=/ et aucun Domain.
  return isSecureCookie(config) ? '__Host-fanours_sid' : 'fanours_sid';
}

function options(config: AppConfig): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', path: '/', secure: isSecureCookie(config) };
}

export function setSessionCookie(
  response: Response,
  config: AppConfig,
  token: string,
  maxAgeMs: number,
): void {
  response.cookie(sessionCookieName(config), token, { ...options(config), maxAge: maxAgeMs });
}

export function clearSessionCookie(response: Response, config: AppConfig): void {
  response.clearCookie(sessionCookieName(config), options(config));
}
