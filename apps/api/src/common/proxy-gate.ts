import type { NextFunction, Request, Response } from 'express';
import { isIP } from 'node:net';
import { safeEqual } from './crypto.js';

export const PROXY_SECRET_HEADER = 'x-proxy-secret';
export const CLIENT_IP_HEADER = 'x-client-ip';

/**
 * L'API a sa propre adresse publique : seul le site, qui connaît le secret, peut l'appeler.
 * L'adresse du visiteur vient alors du site seul, jamais des en-têtes de l'appelant.
 * Demande `trust proxy` à 1 : `request.ip` lit la dernière entrée de X-Forwarded-For.
 */
export function proxyGate(secret: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    // La sonde de l'hébergeur n'a pas le secret.
    if (request.path === '/healthz') return next();
    if (!safeEqual(String(request.headers[PROXY_SECRET_HEADER] ?? ''), secret)) {
      response.status(403).end();
      return;
    }
    const ip = String(request.headers[CLIENT_IP_HEADER] ?? '');
    if (isIP(ip)) request.headers['x-forwarded-for'] = ip;
    else delete request.headers['x-forwarded-for'];
    next();
  };
}
