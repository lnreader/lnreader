import { compareStrings } from '@utils/compareStrings';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '@utils/error';

import { NovelItem, PluginItem } from '@plugins/types';
import { getPlugin } from '@plugins/pluginManager';
import {
  useBrowseSettings,
  useFilteredInstalledPlugins,
} from '@hooks/persisted';
import { useFocusEffect } from '@react-navigation/native';
import { resolveSharedUrl } from '@services/share/resolveSharedUrl';

interface Props {
  defaultSearchText?: string;
  hasResultsOnly?: boolean;
}

export interface GlobalSearchResult {
  isLoading: boolean;
  plugin: PluginItem;
  novels: NovelItem[];
  error?: string | null;
}

export const useGlobalSearch = ({
  defaultSearchText,
  hasResultsOnly = false,
}: Props) => {
  const isFocused = useRef(false);
  const resumeSearch = useRef<() => void>(undefined);
  const plugins = useFilteredInstalledPlugins();
  const { globalSearchConcurrency = 1 } = useBrowseSettings();
  const [search, setSearch] = useState<{
    text: string;
    results: GlobalSearchResult[];
  }>();
  const searchResults =
    search?.text === defaultSearchText ? (search?.results ?? []) : [];

  useFocusEffect(
    useCallback(() => {
      isFocused.current = true;
      resumeSearch.current?.();
      return () => {
        isFocused.current = false;
      };
    }, []),
  );

  useEffect(() => {
    if (!defaultSearchText || resolveSharedUrl(defaultSearchText)) {
      return;
    }

    const searchText = defaultSearchText;
    let active = true;
    let next = 0;
    let running = 0;
    const sources = [...plugins].sort((a, b) => compareStrings(a.name, b.name));
    const concurrency = Math.max(1, Math.floor(globalSearchConcurrency));

    async function searchPlugin(source: PluginItem) {
      let result: GlobalSearchResult;
      try {
        const plugin = getPlugin(source.id);
        if (!plugin) throw new Error(`Unknown plugin: ${source.id}`);
        const novels = await plugin.searchNovels(searchText, 1);
        result = { plugin: source, novels, isLoading: false };
      } catch (error) {
        result = {
          plugin: source,
          novels: [],
          isLoading: false,
          error: getErrorMessage(error),
        };
      }

      if (active) {
        setSearch(previous =>
          previous?.text === searchText
            ? {
                text: searchText,
                results: previous.results.map(entry =>
                  entry.plugin.id === source.id ? result : entry,
                ),
              }
            : previous,
        );
      }
    }

    function schedule() {
      while (
        active &&
        isFocused.current &&
        running < concurrency &&
        next < sources.length
      ) {
        running++;
        void searchPlugin(sources[next++]).then(() => {
          running--;
          schedule();
        });
      }
    }

    const timer = setTimeout(() => {
      setSearch({
        text: searchText,
        results: sources.map(plugin => ({
          plugin,
          novels: [],
          isLoading: true,
        })),
      });
      resumeSearch.current = schedule;
      schedule();
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
      resumeSearch.current = undefined;
    };
  }, [defaultSearchText, globalSearchConcurrency, plugins]);

  const withResults = searchResults.filter(result => result.novels.length > 0);
  const progress = searchResults.length
    ? searchResults.filter(result => !result.isLoading).length /
      searchResults.length
    : 0;
  return {
    searchResults: hasResultsOnly
      ? withResults
      : [
          ...withResults,
          ...searchResults.filter(result => result.novels.length === 0),
        ],
    progress,
  };
};
