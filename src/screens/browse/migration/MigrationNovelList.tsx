import { useState } from 'react';
import { useNovelInLibrary } from '@components/Context/LibraryContext';
import { StyleSheet, FlatList, Text, FlatListProps } from 'react-native';
import GlobalSearchNovelCover from '../globalsearch/GlobalSearchNovelCover';

import { showToast } from '@utils/showToast';
import { getString } from '@i18n/translations';
import { MigrateNovelScreenProps } from '@navigators/types';
import { NovelInfo } from '@database/types';
import { ThemeColors } from '@theme/types';
import type { PluginSearchResult } from '@screens/browse/hooks/usePluginSearch';
import { NovelItem } from '@plugins/types';
import {
  backgroundTasks,
  type MigrationNovelOptions,
} from '@services/backgroundTasks';
import MigrationReviewDialog from './MigrationReviewDialog';

interface MigrationNovelListProps {
  data: PluginSearchResult;
  fromNovel: NovelInfo;
  theme: ThemeColors;
  navigation: MigrateNovelScreenProps['navigation'];
}

interface SelectedNovel {
  path: string;
  name: string;
}

const DEFAULT_MIGRATION_OPTIONS: MigrationNovelOptions = {
  cover: 'destination',
  metadata: 'destination',
  redownloadChapters: true,
};

const MigrationNovelList = ({
  data,
  fromNovel,
  theme,
  navigation,
}: MigrationNovelListProps) => {
  const pluginId = data.plugin.id;
  const [selectedNovel, setSelectedNovel] = useState<SelectedNovel>();
  const [migrationOptions, setMigrationOptions] =
    useState<MigrationNovelOptions>(DEFAULT_MIGRATION_OPTIONS);

  const novelInLibrary = useNovelInLibrary();
  const inLibrary = (path: string) => novelInLibrary(pluginId, path);

  const renderItem: FlatListProps<NovelItem>['renderItem'] = ({ item }) => (
    <GlobalSearchNovelCover
      novel={item}
      theme={theme}
      onPress={() => showModal(item.path, item.name)}
      onLongPress={() =>
        navigation.push('ReaderStack', {
          screen: 'Novel',
          params: { pluginId: pluginId, ...item },
        })
      }
      inLibrary={inLibrary(item.path)}
    />
  );

  const showModal = (path: string, name: string) => {
    if (inLibrary(path)) {
      showToast(getString('browseScreen.migration.novelAlreadyInLibrary'));
    } else {
      setMigrationOptions(DEFAULT_MIGRATION_OPTIONS);
      setSelectedNovel({ path, name });
    }
  };

  const hideMigrateNovelDialog = () => setSelectedNovel(undefined);

  const migrateSelectedNovel = () => {
    if (!selectedNovel) return;

    backgroundTasks.enqueue({
      name: 'MIGRATE_NOVEL',
      data: {
        pluginId,
        fromNovel,
        toNovelPath: selectedNovel.path,
        options: migrationOptions,
      },
    });
    hideMigrateNovelDialog();
  };

  return (
    <>
      <FlatList
        contentContainerStyle={styles.flatListCont}
        horizontal={true}
        data={data.novels}
        keyExtractor={(item, index) => index + item.path}
        renderItem={renderItem}
        ListEmptyComponent={
          <Text
            style={[
              {
                color: theme.onSurfaceVariant,
              },
              styles.padding,
            ]}
          >
            {getString('sourceScreen.noResultsFound')}
          </Text>
        }
      />
      <MigrationReviewDialog
        destinationName={selectedNovel?.name ?? ''}
        options={migrationOptions}
        theme={theme}
        visible={selectedNovel !== undefined}
        onCancel={hideMigrateNovelDialog}
        onChange={setMigrationOptions}
        onMigrate={migrateSelectedNovel}
      />
    </>
  );
};

export default MigrationNovelList;

const styles = StyleSheet.create({
  flatListCont: {
    flexGrow: 1,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  padding: { padding: 8, paddingVertical: 4 },
});
