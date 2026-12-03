import { existsSync, readdirSync } from 'node:fs';

export function isHidden(name: string): boolean {
  return name.startsWith('.');
}

export function listVisible(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => !isHidden(name))
    .sort();
}

export function ifPresent<T>(read: () => T): T | null {
  try {
    return read();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
