import { ENV_NAMES, type EnvName } from './env-schema.js';

export interface EnvMatrix {
  readonly env: EnvName;
  readonly isProduction: boolean;
  readonly logLevel: 'debug' | 'info' | 'warn' | 'error';
  readonly traceSampleRatio: number;
  readonly traceSampleRatioOnError: number;
  readonly hstsEnabled: boolean;
  readonly sessionCookieSecure: boolean;
  readonly piiScanEnabled: boolean;
}

const MATRICES: Record<EnvName, Omit<EnvMatrix, 'env'>> = {
  local: {
    isProduction: false,
    logLevel: 'debug',
    traceSampleRatio: 1,
    traceSampleRatioOnError: 1,
    hstsEnabled: false,
    sessionCookieSecure: false,
    piiScanEnabled: false,
  },
  test: {
    isProduction: false,
    logLevel: 'warn',
    traceSampleRatio: 1,
    traceSampleRatioOnError: 1,
    hstsEnabled: false,
    sessionCookieSecure: false,
    piiScanEnabled: true,
  },
  staging: {
    isProduction: false,
    logLevel: 'info',
    traceSampleRatio: 0.25,
    traceSampleRatioOnError: 1,
    hstsEnabled: false,
    sessionCookieSecure: true,
    piiScanEnabled: true,
  },
  production: {
    isProduction: true,
    logLevel: 'info',
    traceSampleRatio: 0.1,
    traceSampleRatioOnError: 1,
    hstsEnabled: true,
    sessionCookieSecure: true,
    piiScanEnabled: true,
  },
};

function isEnvName(value: string | undefined): value is EnvName {
  return (ENV_NAMES as readonly (string | undefined)[]).includes(value);
}

export function envMatrix(env: NodeJS.ProcessEnv): EnvMatrix {
  const raw = env['APP_ENV'];
  if (!isEnvName(raw)) {
    throw new Error(`APP_ENV invalide: ${String(raw)}`);
  }
  return { env: raw, ...MATRICES[raw] };
}
