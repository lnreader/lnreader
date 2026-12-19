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

export interface PluginSearchResult {
  isLoading: boolean;
  plugin: PluginItem;
  novels: NovelItem[];
  error?: string | null;
}

const EMPTY_RESULTS: PluginSearchResult[] = [];

export const usePluginSearch = (
  searchText: string | undefined,
  { debounceMs = 0, sortByName = false } = {},
) => {
  const isFocused = useRef(false);
  const resumeSearch = useRef<() => void>(undefined);
  const plugins = useFilteredInstalledPlugins();
  const { globalSearchConcurrency = 1 } = useBrowseSettings();
  const [search, setSearch] = useState<{
    text: string;
    results: PluginSearchResult[];
  }>();
  const searchResults =
    search?.text === searchText
      ? (search?.results ?? EMPTY_RESULTS)
      : EMPTY_RESULTS;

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
    if (!searchText) {
      return;
    }

    const query = searchText;
    let active = true;
    let next = 0;
    let running = 0;
    const sources = sortByName
      ? [...plugins].sort((a, b) => compareStrings(a.name, b.name))
      : plugins;
    const concurrency = Math.max(1, Math.floor(globalSearchConcurrency));

    async function searchPlugin(source: PluginItem) {
      let result: PluginSearchResult;
      try {
        const plugin = getPlugin(source.id);
        if (!plugin) throw new Error(`Unknown plugin: ${source.id}`);
        const novels = await plugin.searchNovels(query, 1);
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
          previous?.text === query
            ? {
                text: query,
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
        text: query,
        results: sources.map(plugin => ({
          plugin,
          novels: [],
          isLoading: true,
        })),
      });
      resumeSearch.current = schedule;
      schedule();
    }, debounceMs);

    return () => {
      active = false;
      clearTimeout(timer);
      resumeSearch.current = undefined;
    };
  }, [searchText, globalSearchConcurrency, plugins, debounceMs, sortByName]);

  const progress = searchResults.length
    ? searchResults.filter(result => !result.isLoading).length /
      searchResults.length
    : 0;
  return { searchResults, progress, sourceCount: plugins.length };
};
