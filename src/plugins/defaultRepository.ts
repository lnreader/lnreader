import { dbManager } from '@database/db';
import { createRepository } from '@database/queries/RepositoryQueries';
import { repositorySchema } from '@database/schema';

export const DEFAULT_PLUGIN_REPOSITORY_URL =
  'https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json';

/**
 * Adds the default plugin repository when no repository exists yet, so a
 * fresh install can browse sources right away. Existing repositories are never
 * touched. If every repository is deleted, this one is added again on the next
 * launch.
 */
export const ensureDefaultRepository = async (): Promise<void> => {
  const existing = await dbManager
    .select({ id: repositorySchema.id })
    .from(repositorySchema)
    .limit(1)
    .all();
  if (existing.length === 0) {
    await createRepository(DEFAULT_PLUGIN_REPOSITORY_URL);
  }
};
