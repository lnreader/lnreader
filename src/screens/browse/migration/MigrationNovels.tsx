import { View, Text, FlatList, StyleSheet, FlatListProps } from 'react-native';
import { ProgressBar } from 'react-native-paper';
import { useTheme } from '@hooks/persisted';

import EmptyView from '@components/EmptyView';
import MigrationNovelList from './MigrationNovelList';

import { Appbar, SafeAreaView } from '@components';
import GlobalSearchSkeletonLoading from '../loadingAnimation/GlobalSearchSkeletonLoading';
import { MigrateNovelScreenProps } from '@navigators/types';

import {
  usePluginSearch,
  type PluginSearchResult,
} from '@screens/browse/hooks/usePluginSearch';

const MigrationNovels = ({ navigation, route }: MigrateNovelScreenProps) => {
  const { novel } = route.params;
  const theme = useTheme();

  const { searchResults, progress, sourceCount } = usePluginSearch(novel.name);

  const colorError = {
    color: theme.isDark ? '#F2B8B5' : '#B3261E',
  };

  const renderItem: FlatListProps<PluginSearchResult>['renderItem'] = ({
    item,
  }) => (
    <>
      <View style={styles.padding}>
        <Text style={{ color: theme.onSurface }}>{item.plugin.name}</Text>
        <Text style={[{ color: theme.onSurfaceVariant }, styles.fontSize]}>
          {item.plugin.lang}
        </Text>
      </View>
      {item.error ? (
        <Text style={[styles.error, colorError]}>{item.error}</Text>
      ) : item.isLoading ? (
        <GlobalSearchSkeletonLoading theme={theme} />
      ) : (
        <MigrationNovelList
          data={item}
          fromNovel={novel} // the novel will be migrated from
          theme={theme}
          navigation={navigation}
        />
      )}
    </>
  );

  return (
    <SafeAreaView excludeTop>
      <Appbar
        title={novel.name}
        handleGoBack={navigation.goBack}
        theme={theme}
      />
      {progress > 0 ? (
        <ProgressBar
          color={theme.primary}
          progress={Math.round(1000 * progress) / 1000}
        />
      ) : null}
      <FlatList
        contentContainerStyle={styles.flexGrow}
        data={searchResults}
        keyExtractor={item => item.plugin.id}
        renderItem={renderItem}
        ListEmptyComponent={
          <EmptyView
            icon="__φ(．．)"
            description={`Search a novel in your pinned plugins ${
              sourceCount === 0 ? '(No plugins pinned)' : ''
            }`}
          />
        }
      />
    </SafeAreaView>
  );
};

export default MigrationNovels;

const styles = StyleSheet.create({
  error: {
    paddingHorizontal: 8,
    paddingVertical: 16,
  },
  flexGrow: { flexGrow: 1, padding: 4 },
  padding: { padding: 8, paddingVertical: 16 },
  fontSize: { fontSize: 12 },
});
