import { eq, sql, inArray, and, ne, count, notInArray } from 'drizzle-orm';
import { BackupCategory, Category, NovelCategory, CCategory } from '../types';
import { showToast } from '@utils/showToast';
import { getString } from '@i18n/translations';
import { dbManager } from '@database/db';
import {
  categorySchema,
  novelCategorySchema,
  type CategoryRow,
} from '@database/schema';
import { BUILT_IN_CATEGORY_IDS } from '@database/constants';

const DEFAULT_CATEGORY_ID = BUILT_IN_CATEGORY_IDS.default;

const normalizeCategoryName = (categoryName: string): string => {
  const normalizedName = categoryName.trim();
  if (!normalizedName) {
    throw new Error('Category name cannot be empty');
  }
  return normalizedName;
};

/**
 * Query for all categories with their novel IDs. Selectable as a live query:
 * the aggregate is aliased so raw result rows expose `novelIds`.
 */
export const getCategoriesQuery = () =>
  dbManager
    .select({
      id: categorySchema.id,
      name: categorySchema.name,
      sort: categorySchema.sort,
      novelIds: sql<
        string | null
      >`GROUP_CONCAT(${novelCategorySchema.novelId} ORDER BY ${novelCategorySchema.novelId})`.as(
        'novelIds',
      ),
      // GROUP_CONCAT skips the NULLs the CASE yields for unpinned links.
      pinnedNovelIds: sql<
        string | null
      >`GROUP_CONCAT(CASE WHEN ${novelCategorySchema.pinned} THEN ${novelCategorySchema.novelId} END)`.as(
        'pinnedNovelIds',
      ),
    })
    .from(categorySchema)
    .leftJoin(
      novelCategorySchema,
      eq(novelCategorySchema.categoryId, categorySchema.id),
    )
    .groupBy(categorySchema.id, categorySchema.name, categorySchema.sort)
    .orderBy(categorySchema.sort);

/**
 * Get all categories with their novel IDs using Drizzle ORM
 */
export const getCategoriesFromDb = async (): Promise<
  (CategoryRow & {
    novelIds: string | null;
    pinnedNovelIds: string | null;
  })[]
> => getCategoriesQuery().all();

export const hasUserCategories = async (): Promise<boolean> => {
  const category = await dbManager
    .select({ id: categorySchema.id })
    .from(categorySchema)
    .where(notInArray(categorySchema.id, Object.values(BUILT_IN_CATEGORY_IDS)))
    .limit(1)
    .get();
  return category !== undefined;
};

/**
 * Get categories with novel count for the specified novels
 */
export const getCategoriesWithCount = async (
  novelIds: number[],
): Promise<CCategory[]> => {
  if (!novelIds.length) {
    return await dbManager
      .select({
        id: categorySchema.id,
        name: categorySchema.name,
        sort: categorySchema.sort,
        novelsCount: sql<number>`0`,
      })
      .from(categorySchema)
      .where(ne(categorySchema.id, 2))
      .orderBy(categorySchema.sort)
      .all();
  }

  // A plain read: a Drizzle transaction here would run outside the write
  // queue and COMMIT whatever write transaction is open on the connection.
  const subquery = dbManager
    .select({
      categoryId: novelCategorySchema.categoryId,
      novelsCount: count(novelCategorySchema.novelId).as('novelsCount'),
    })
    .from(novelCategorySchema)
    .where(inArray(novelCategorySchema.novelId, novelIds))
    .groupBy(novelCategorySchema.categoryId)
    .as('NC');

  return await dbManager
    .select({
      id: categorySchema.id,
      name: categorySchema.name,
      sort: categorySchema.sort,
      novelsCount: sql<number>`COALESCE(${subquery.novelsCount}, 0)`,
    })
    .from(categorySchema)
    .leftJoin(subquery, eq(categorySchema.id, subquery.categoryId))
    .where(ne(categorySchema.id, 2))
    .orderBy(categorySchema.sort);
};

/**
 * Create a new category using Drizzle ORM
 */
export const createCategory = async (
  categoryName: string,
): Promise<CategoryRow> => {
  const normalizedName = normalizeCategoryName(categoryName);

  return await dbManager.write(async tx => {
    const categoryCount = await tx.$count(categorySchema);
    const row = await tx
      .insert(categorySchema)
      .values({ name: normalizedName, sort: categoryCount + 1 })
      .returning()
      .get();
    return row;
  });
};

/**
 * Delete a category by ID with proper handling of novels
 * Before deletion, reassigns novels that only belong to this category to the default category
 */
export const deleteCategoryById = async (category: Category): Promise<void> => {
  if (category.id <= 2) {
    return showToast(getString('categories.cantDeleteDefault'));
  }

  await dbManager.write(async tx => {
    const defaultCategoryId = 1;

    // Find novels that only belong to this category
    const novelsWithOnlyThisCategory = await tx
      .select({ novelId: novelCategorySchema.novelId })
      .from(novelCategorySchema)
      .groupBy(novelCategorySchema.novelId)
      .having(sql`COUNT(${novelCategorySchema.categoryId}) = 1`)
      .all();

    const novelIds = novelsWithOnlyThisCategory.map(row => row.novelId);

    // Update those novels to belong to the default category
    if (novelIds.length > 0) {
      await tx
        .update(novelCategorySchema)
        .set({ categoryId: defaultCategoryId, pinned: false })
        .where(
          and(
            inArray(novelCategorySchema.novelId, novelIds),
            eq(novelCategorySchema.categoryId, category.id),
          ),
        )
        .run();
    }

    // Delete the category
    await tx
      .delete(categorySchema)
      .where(eq(categorySchema.id, category.id))
      .run();
  });
};

/**
 * Pin or unpin novels inside one category. Novels that are not linked to the
 * category have no row to update and are skipped.
 */
export const setNovelsPinnedInCategory = async (
  novelIds: number[],
  categoryId: number,
  pinned: boolean,
): Promise<void> => {
  if (!novelIds.length) {
    return;
  }

  await dbManager.write(async tx => {
    for (let i = 0; i < novelIds.length; i += NOVEL_CATEGORY_BATCH_SIZE) {
      await tx
        .update(novelCategorySchema)
        .set({ pinned })
        .where(
          and(
            eq(novelCategorySchema.categoryId, categoryId),
            inArray(
              novelCategorySchema.novelId,
              novelIds.slice(i, i + NOVEL_CATEGORY_BATCH_SIZE),
            ),
          ),
        )
        .run();
    }
  });
};

/**
 * Update a category name using Drizzle ORM
 */
export const updateCategory = async (
  categoryId: number,
  categoryName: string,
): Promise<void> => {
  if (categoryId === DEFAULT_CATEGORY_ID) {
    return;
  }

  const normalizedName = normalizeCategoryName(categoryName);

  await dbManager.write(async tx => {
    await tx
      .update(categorySchema)
      .set({ name: normalizedName })
      .where(eq(categorySchema.id, categoryId))
      .run();
  });
};

/**
 * Check if a category name already exists using Drizzle ORM
 */
export const isCategoryNameDuplicate = (categoryName: string): boolean => {
  const normalizedName = categoryName.trim();
  if (!normalizedName) {
    return false;
  }

  const result = dbManager.getSync(
    dbManager
      .select({ id: categorySchema.id })
      .from(categorySchema)
      .where(eq(categorySchema.name, normalizedName)),
  );

  return !!result;
};

/**
 * Update the sort order of categories
 */
export const updateCategoryOrderInDb = async (
  categories: Category[],
): Promise<void> => {
  if (!categories.length) {
    return;
  }

  await dbManager.write(async tx => {
    for (const [index, category] of categories.entries()) {
      await tx
        .update(categorySchema)
        .set({ sort: index + 1 })
        .where(eq(categorySchema.id, category.id))
        .run();
    }
  });
};

/**
 * Get all novel-category associations
 */
export const getAllNovelCategories = async (): Promise<NovelCategory[]> => {
  return await dbManager.select().from(novelCategorySchema).all();
};

const NOVEL_CATEGORY_BATCH_SIZE = 500;

/**
 * Restore a category from backup
 * Used during the restore process
 */
export const _restoreCategory = async (
  category: BackupCategory,
  novelIdMap?: ReadonlyMap<number, number>,
): Promise<number> => {
  return dbManager.write(async tx => {
    const isDefaultCategory = category.id === DEFAULT_CATEGORY_ID;
    const normalizedName = isDefaultCategory
      ? undefined
      : normalizeCategoryName(category.name);
    const existingByName = normalizedName
      ? await tx
          .select({ id: categorySchema.id })
          .from(categorySchema)
          .where(eq(categorySchema.name, normalizedName))
          .get()
      : undefined;
    const existingDefault =
      existingByName || !isDefaultCategory
        ? undefined
        : await tx
            .select({ id: categorySchema.id })
            .from(categorySchema)
            .where(eq(categorySchema.id, DEFAULT_CATEGORY_ID))
            .get();

    let categoryId = existingByName?.id ?? existingDefault?.id;
    if (!categoryId) {
      const restoredCategory = await tx
        .insert(categorySchema)
        .values({
          name: normalizedName ?? getString('categories.default'),
          sort: category.sort,
        })
        .returning({ id: categorySchema.id })
        .get();
      categoryId = restoredCategory.id;
    }

    // Insert novel-category associations
    const novelIds = category.novelIds ?? [];
    const pinnedBackupIds = new Set(category.pinnedNovelIds ?? []);
    const pinnedNovelIds: number[] = [];
    for (let i = 0; i < novelIds.length; i += NOVEL_CATEGORY_BATCH_SIZE) {
      const rows = novelIds
        .slice(i, i + NOVEL_CATEGORY_BATCH_SIZE)
        .map(backupNovelId => {
          const novelId = novelIdMap?.get(backupNovelId) ?? backupNovelId;
          const pinned = pinnedBackupIds.has(backupNovelId);
          if (pinned) pinnedNovelIds.push(novelId);
          return { categoryId, novelId, pinned };
        });
      await tx
        .insert(novelCategorySchema)
        .values(rows)
        .onConflictDoNothing()
        .run();
    }

    // Links that already existed were skipped above: pin them, never unpin.
    for (let i = 0; i < pinnedNovelIds.length; i += NOVEL_CATEGORY_BATCH_SIZE) {
      await tx
        .update(novelCategorySchema)
        .set({ pinned: true })
        .where(
          and(
            eq(novelCategorySchema.categoryId, categoryId),
            inArray(
              novelCategorySchema.novelId,
              pinnedNovelIds.slice(i, i + NOVEL_CATEGORY_BATCH_SIZE),
            ),
          ),
        )
        .run();
    }

    return categoryId;
  });
};
