import { useCallback, useEffect } from 'react';
import { FlatList, ListRenderItemInfo, StyleSheet } from 'react-native';
import { FAB, Portal } from 'react-native-paper';

import { Appbar, EmptyView, SafeAreaView } from '@components';

import {
  createRepository,
  isRepoUrlDuplicated,
  setRepositoryEnabled,
  updateRepository,
} from '@database/queries/RepositoryQueries';
import { Repository } from '@database/types';
import { useBoolean } from '@hooks/index';
import { usePluginActions, useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';

import AddRepositoryModal from './components/AddRepositoryModal';
import RepositoryCard from './components/RepositoryCard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RespositorySettingsScreenProps } from '@navigators/types';
import { showToast } from '@utils/showToast';
import { useLiveQuery } from '@database/manager/liveQuery';
import { repositorySchema } from '@database/schema';
import { dbManager } from '@database/db';

const SettingsBrowseScreen = ({
  route: { params },
  navigation,
}: RespositorySettingsScreenProps) => {
  const theme = useTheme();
  const { bottom, right } = useSafeAreaInsets();
  const { refreshPlugins } = usePluginActions();

  const repositories = useLiveQuery(dbManager.select().from(repositorySchema), [
    { table: 'Repository' },
  ]);

  const {
    value: addRepositoryModalVisible,
    setTrue: showAddRepositoryModal,
    setFalse: closeAddRepositoryModal,
  } = useBoolean();

  const upsertRepository = useCallback(
    async (repositoryUrl: string, repository?: Repository) => {
      if (
        !new RegExp(/https?:\/\/(.*)plugins\.min\.json/).test(repositoryUrl)
      ) {
        showToast('Repository URL is invalid');
        return;
      }

      if (await isRepoUrlDuplicated(repositoryUrl)) {
        showToast('A respository with this url already exists!');
      } else {
        if (repository) {
          await updateRepository(repository.id, repositoryUrl);
        } else {
          await createRepository(repositoryUrl);
        }
        const { failedRepositoryCount } = await refreshPlugins();
        if (failedRepositoryCount) {
          showToast(getString('browseScreen.repositoriesUnreachable'));
        }
      }
    },
    [refreshPlugins],
  );

  const toggleRepository = useCallback(
    async (repository: Repository) => {
      try {
        await setRepositoryEnabled(repository.id, !repository.enabled);
        const { failedRepositoryCount } = await refreshPlugins({
          clearUnavailableUpdates: repository.enabled,
        });
        if (failedRepositoryCount) {
          showToast(getString('browseScreen.repositoriesUnreachable'));
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error));
      }
    },
    [refreshPlugins],
  );

  const renderRepository = useCallback(
    ({ item }: ListRenderItemInfo<Repository>) => (
      <RepositoryCard
        repository={{ ...item, enabled: Boolean(item.enabled) }}
        refetchRepositories={refreshPlugins}
        toggleRepository={toggleRepository}
        upsertRepository={upsertRepository}
      />
    ),
    [refreshPlugins, toggleRepository, upsertRepository],
  );

  useEffect(() => {
    if (params?.url) {
      upsertRepository(params.url);
    }
  }, [params, upsertRepository]);

  return (
    <SafeAreaView excludeTop>
      <Appbar
        mode="small"
        title={getString('browseScreen.repositories')}
        handleGoBack={() => {
          if (navigation.canGoBack()) {
            navigation.goBack();
          }
        }}
        theme={theme}
      />

      <FlatList
        data={repositories}
        contentContainerStyle={styles.contentCtn}
        keyExtractor={repository => repository.id.toString()}
        renderItem={renderRepository}
        ListEmptyComponent={
          <EmptyView
            icon="Σ(ಠ_ಠ)"
            description={getString('repositories.emptyMsg')}
            theme={theme}
          />
        }
      />
      <FAB
        style={[styles.fab, { backgroundColor: theme.primary, right, bottom }]}
        color={theme.onPrimary}
        label={getString('common.add')}
        uppercase={false}
        onPress={showAddRepositoryModal}
        icon={'plus'}
      />
      <Portal>
        <AddRepositoryModal
          visible={addRepositoryModalVisible}
          closeModal={closeAddRepositoryModal}
          upsertRepository={upsertRepository}
        />
      </Portal>
    </SafeAreaView>
  );
};

export default SettingsBrowseScreen;

const styles = StyleSheet.create({
  contentCtn: {
    flexGrow: 1,
    paddingBottom: 100,
    paddingVertical: 16,
  },
  fab: {
    margin: 16,
    position: 'absolute',
    right: 0,
  },
});
