import { StyleSheet, View, FlatList, Text, FlatListProps } from 'react-native';

import MigrationSourceItem from './MigrationSourceItem';

import { useFilteredInstalledPlugins, useTheme } from '@hooks/persisted';
import { useMemo } from 'react';
import { useLiveQuery } from '@database/manager/liveQuery';
import { getLibraryCountsBySourceQuery } from '@database/queries/LibraryQueries';
import { Appbar } from '@components';
import { MigrationScreenProps } from '@navigators/types';
import { PluginItem } from '@plugins/types';
import { getString } from '@i18n/translations';

const Migration = ({ navigation }: MigrationScreenProps) => {
  const theme = useTheme();

  const query = useMemo(() => getLibraryCountsBySourceQuery(), []);
  const counts = useLiveQuery(query, [{ table: 'Novel' }]);
  const novelsPerSource = useMemo(
    () => new Map(counts.map(({ pluginId, novels }) => [pluginId, novels])),
    [counts],
  );
  const filteredInstalledPlugins = useFilteredInstalledPlugins();
  const plugins = filteredInstalledPlugins.filter(plugin =>
    novelsPerSource.has(plugin.id),
  );

  const renderItem: FlatListProps<PluginItem>['renderItem'] = ({ item }) => (
    <MigrationSourceItem
      item={item}
      theme={theme}
      noOfNovels={novelsPerSource.get(item.id) ?? 0}
      onPress={() => navigation.navigate('SourceNovels', { pluginId: item.id })}
    />
  );

  const ListHeaderComponent = (
    <Text style={[{ color: theme.onSurfaceVariant }, styles.listHeader]}>
      {getString('browseScreen.migration.selectSourceDesc')}
    </Text>
  );

  return (
    <View style={styles.container}>
      <Appbar
        title={getString('browseScreen.migration.selectSource')}
        handleGoBack={navigation.goBack}
        theme={theme}
      />
      <FlatList
        data={plugins}
        contentContainerStyle={styles.paddingBottom}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        ListHeaderComponent={ListHeaderComponent}
      />
    </View>
  );
};

export default Migration;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  paddingBottom: { paddingBottom: 48 },

  listHeader: {
    padding: 20,
    paddingBottom: 10,
    textTransform: 'uppercase',
  },
});
