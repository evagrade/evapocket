import { tr } from '../i18n';

/**
 * Convierte un nombre de Moodle (a veces en MAYÚSCULAS o minúsculas) en formato "Nombre Compuesto".
 * Devuelve undefined si no hay nombre utilizable.
 */
export function formatFirstName(name?: string | null): string | undefined {
  const clean = (name || '').trim();
  if (!clean) return undefined;
  return clean
    .toLocaleLowerCase('es')
    .split(/\s+/)
    .map((w) => w.charAt(0).toLocaleUpperCase('es') + w.slice(1))
    .join(' ');
}

/** Mensaje de bienvenida; personalizado solo cuando se conoce el nombre de la cuenta conectada. */
export function buildWelcomeText(firstName?: string | null): string {
  const name = formatFirstName(firstName);
  const hello = name ? tr('app.welcomeHello', { name }) : tr('app.welcomeHelloAnon');
  return `${hello} ${tr('app.welcomeBody')}`;
}
