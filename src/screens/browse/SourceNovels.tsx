import { useCallback, useState } from 'react';
import { StyleSheet, View, FlatList, Text, FlatListProps } from 'react-native';
import { Appbar as MaterialAppbar } from 'react-native-paper';
import xor from 'lodash-es/xor';
import { useTheme } from '@hooks/persisted';
import { useBackHandler } from '@hooks';

import ListView from '../../components/ListView';
import { Appbar } from '@components';
import { SourceNovelsScreenProps } from '@navigators/types';
import { getString } from '@i18n/translations';
import { useLibraryNovels } from '@screens/library/hooks/useLibrary';
import type { MigrationSourceNovel } from './migration/massMigration';

const SourceNovels = ({ navigation, route }: SourceNovelsScreenProps) => {
  const pluginId = route.params.pluginId;
  const theme = useTheme();
  const { library } = useLibraryNovels();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const sourceNovels: MigrationSourceNovel[] = library.filter(
    novel => novel.pluginId === pluginId,
  );
  const isSelecting = selectedIds.length > 0;
  const toggleSelected = (id: number) =>
    setSelectedIds(prev => xor(prev, [id]));

  useBackHandler(
    useCallback(() => {
      if (!selectedIds.length) return false;
      setSelectedIds([]);
      return true;
    }, [selectedIds.length]),
  );

  const renderItem: FlatListProps<MigrationSourceNovel>['renderItem'] = ({
    item,
  }) => (
    <ListView
      item={item}
      theme={theme}
      isSelected={selectedIds.includes(item.id)}
      onLongPress={() => toggleSelected(item.id)}
      onPress={() =>
        isSelecting
          ? toggleSelected(item.id)
          : navigation.navigate('MigrateNovel', {
              novel: item,
            })
      }
    />
  );

  return (
    <View style={styles.container}>
      <Appbar
        title={
          isSelecting
            ? getString('browseScreen.migration.selectedCount', {
                count: selectedIds.length,
              })
            : getString('browseScreen.selectNovel')
        }
        handleGoBack={
          isSelecting ? () => setSelectedIds([]) : navigation.goBack
        }
        theme={theme}
      >
        {isSelecting ? (
          <>
            <MaterialAppbar.Action
              icon="select-all"
              iconColor={theme.onSurface}
              onPress={() =>
                setSelectedIds(sourceNovels.map(novel => novel.id))
              }
            />
            <MaterialAppbar.Action
              icon="arrow-right"
              iconColor={theme.onSurface}
              onPress={() => {
                navigation.navigate('MassMigration', {
                  pluginId,
                  novels: sourceNovels.filter(novel =>
                    selectedIds.includes(novel.id),
                  ),
                });
                setSelectedIds([]);
              }}
            />
          </>
        ) : null}
      </Appbar>
      <FlatList
        data={sourceNovels}
        keyExtractor={item => 'migrateFrom' + item.id}
        renderItem={renderItem}
        extraData={selectedIds}
        ListHeaderComponent={
          sourceNovels.length > 1 ? (
            <Text style={[{ color: theme.onSurfaceVariant }, styles.hint]}>
              {getString('browseScreen.migration.longPressToSelect')}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          <Text
            style={[
              {
                color: theme.onSurfaceVariant,
              },
              styles.text,
            ]}
          >
            {getString('browseScreen.noSource')}
          </Text>
        }
      />
    </View>
  );
};

export default SourceNovels;

const styles = StyleSheet.create({
  container: { flex: 1 },
  hint: { paddingHorizontal: 16, paddingVertical: 8 },
  text: { padding: 20, textAlign: 'center' },
});
