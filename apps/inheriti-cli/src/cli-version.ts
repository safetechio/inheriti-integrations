import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

export const CLI_VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export const COMPOSE_RUNTIME = fileURLToPath(new URL('../dist/compose-runtime/', import.meta.url));
