import { eq } from 'drizzle-orm';
import { dbManager } from '@database/db';
import { repositorySchema, type RepositoryRow } from '@database/schema';

export const getRepositoriesQuery = () =>
  dbManager.select().from(repositorySchema);

export const getRepositoriesFromDb = async (): Promise<RepositoryRow[]> => {
  return getRepositoriesQuery().orderBy(repositorySchema.id).all();
};

export const getEnabledRepositoriesFromDb = async (): Promise<
  RepositoryRow[]
> => {
  return dbManager
    .select()
    .from(repositorySchema)
    .where(eq(repositorySchema.enabled, true))
    .orderBy(repositorySchema.id)
    .all();
};

export const isRepoUrlDuplicated = async (repoUrl: string) => {
  const result = await dbManager
    .select({ count: repositorySchema.id })
    .from(repositorySchema)
    .where(eq(repositorySchema.url, repoUrl))
    .get();

  return !!result;
};

export const createRepository = async (
  repoUrl: string,
): Promise<RepositoryRow> => {
  const row = await dbManager.write(
    async tx =>
      await tx
        .insert(repositorySchema)
        .values({ url: repoUrl })
        .returning()
        .get(),
  );
  return row;
};

export const deleteRepositoryById = async (id: number): Promise<void> => {
  await dbManager.write(async tx => {
    await tx.delete(repositorySchema).where(eq(repositorySchema.id, id)).run();
  });
};

export const updateRepository = async (
  id: number,
  url: string,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(repositorySchema)
      .set({ url })
      .where(eq(repositorySchema.id, id))
      .run();
  });
};

export const setRepositoryEnabled = async (
  id: number,
  enabled: boolean,
): Promise<void> => {
  await dbManager.write(async tx => {
    await tx
      .update(repositorySchema)
      .set({ enabled })
      .where(eq(repositorySchema.id, id))
      .run();
  });
};

export const _restoreRepository = async (repo: {
  url: string;
  enabled?: boolean;
}): Promise<void> => {
  if (await isRepoUrlDuplicated(repo.url)) {
    return;
  }
  await dbManager.write(async tx => {
    await tx
      .insert(repositorySchema)
      .values({
        url: repo.url,
        enabled: repo.enabled ?? true,
      })
      .run();
  });
};
