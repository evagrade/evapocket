import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_LINUX_LLMLITE_PORT = '9191';
export const DEFAULT_LINUX_LLMLITE_NAME = 'LiteLLM Local (Tunnel)';

/**
 * Parser ligero de archivos .env locales (.env.local / .env.development.local)
 * sin dependencias externas.
 */
export function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const result = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }

  return result;
}

/**
 * Construye el entorno para ejecutar EvaPocket Desktop en desarrollo.
 * En Linux, configura por defecto el endpoint local del túnel LiteLLM
 * (a local SSH tunnel -> http://127.0.0.1:9191/v1),
 * permitiendo sobreescribir URL, API Key o modelo vía variables de entorno
 * o .env.local / .env.development.local (ignorados por git).
 */
export function buildDesktopDevEnv(baseEnv = process.env, cwd = process.cwd(), platform = process.platform) {
  const fileEnv = {
    ...parseEnvFile(path.join(cwd, '.env.local')),
    ...parseEnvFile(path.join(cwd, '.env.development.local')),
  };

  const merged = {
    ...fileEnv,
    ...baseEnv,
  };

  if (platform === 'linux' && merged.EVAPOCKET_DISABLE_DEV_AI !== '1') {
    const localPort = (merged.LOCAL_PORT || DEFAULT_LINUX_LLMLITE_PORT).trim() || DEFAULT_LINUX_LLMLITE_PORT;
    if (!merged.EVAPOCKET_DEV_AI_URL) {
      merged.EVAPOCKET_DEV_AI_URL = `http://127.0.0.1:${localPort}/v1`;
    }
    if (!merged.EVAPOCKET_DEV_AI_NAME) {
      merged.EVAPOCKET_DEV_AI_NAME = DEFAULT_LINUX_LLMLITE_NAME;
    }
  }

  return merged;
}
