import { normalizeImportName } from './imports';

export function isKnownGatekeeperName(name: string, gatekeeperNames: readonly string[]): boolean {
  const normalized = normalizeImportName(name);
  return Boolean(normalized && gatekeeperNames.some((gatekeeperName) =>
    normalizeImportName(gatekeeperName) === normalized));
}
