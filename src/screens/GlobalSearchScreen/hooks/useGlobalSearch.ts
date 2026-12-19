import { useMemo } from 'react';
import { resolveSharedUrl } from '@services/share/resolveSharedUrl';
import {
  usePluginSearch,
  type PluginSearchResult,
} from '@screens/browse/hooks/usePluginSearch';

export type GlobalSearchResult = PluginSearchResult;

export const useGlobalSearch = ({
  defaultSearchText,
  hasResultsOnly = false,
}: {
  defaultSearchText?: string;
  hasResultsOnly?: boolean;
}) => {
  const searchText = useMemo(
    () =>
      defaultSearchText && !resolveSharedUrl(defaultSearchText)
        ? defaultSearchText
        : undefined,
    [defaultSearchText],
  );
  const { searchResults, progress } = usePluginSearch(searchText, {
    debounceMs: 300,
    sortByName: true,
  });
  const results = useMemo(() => {
    const withResults = searchResults.filter(
      result => result.novels.length > 0,
    );
    return hasResultsOnly
      ? withResults
      : [
          ...withResults,
          ...searchResults.filter(result => result.novels.length === 0),
        ];
  }, [hasResultsOnly, searchResults]);

  return { searchResults: results, progress };
};
