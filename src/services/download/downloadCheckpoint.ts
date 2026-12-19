export type DownloadCheckpoint = {
  nextIndex: number;
  failures: string[];
  // Older checkpoints completed translation inline up to nextIndex.
  translationIndex?: number;
  skipped?: number[];
};

export const parseDownloadCheckpoint = (
  checkpoint: string | undefined,
  chapterCount: number,
): DownloadCheckpoint => {
  if (!checkpoint) return { nextIndex: 0, failures: [] };

  try {
    const parsed = JSON.parse(checkpoint) as Partial<DownloadCheckpoint>;
    const result: DownloadCheckpoint = {
      nextIndex:
        typeof parsed.nextIndex === 'number' &&
        Number.isInteger(parsed.nextIndex)
          ? Math.min(Math.max(parsed.nextIndex, 0), chapterCount)
          : 0,
      failures: Array.isArray(parsed.failures)
        ? parsed.failures.filter(
            (failure): failure is string => typeof failure === 'string',
          )
        : [],
    };
    if (
      typeof parsed.translationIndex === 'number' &&
      Number.isInteger(parsed.translationIndex)
    ) {
      result.translationIndex = Math.min(
        Math.max(parsed.translationIndex, 0),
        result.nextIndex,
      );
      if (Array.isArray(parsed.skipped)) {
        result.skipped = parsed.skipped.filter(
          index =>
            Number.isInteger(index) && index >= 0 && index < result.nextIndex,
        );
      }
    }
    return result;
  } catch {
    return { nextIndex: 0, failures: [] };
  }
};
