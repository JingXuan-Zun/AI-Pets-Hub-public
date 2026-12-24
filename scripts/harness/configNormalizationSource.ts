import { readdirSync, readFileSync } from 'node:fs';

/** The source text of the config normalizer: its entry file and its parts in src/pet-config/. */
export function readConfigNormalizationSource() {
  const parts = readdirSync('src/pet-config').filter((name) => name.endsWith('.ts')).map((name) => `src/pet-config/${name}`);
  return ['src/petConfigNormalization.ts', ...parts].map((file) => readFileSync(file, 'utf8')).join('\n');
}
