import { randomBytes } from 'node:crypto';
import { type CaseHistoryEntry, type Difficulty, type GeneratedCase, generateCase } from '@itvr/shared';

/**
 * Server entry point to the shared procedural generator. Seeds come from the
 * server's CSPRNG so clients cannot predict cases; a fixed seed can be passed to
 * replay one for debugging. Fault templates and validation live in
 * `shared/src/faults` and `shared/src/cases` so practice mode uses the same code.
 */
export function createCase(
  difficulty: Difficulty,
  seed: string = randomBytes(6).toString('hex'),
  history: readonly CaseHistoryEntry[] = [],
): GeneratedCase {
  return generateCase({ seed, difficulty, history });
}
