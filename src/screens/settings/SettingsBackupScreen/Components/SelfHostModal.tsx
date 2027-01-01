import { isValidBackupName, list } from '@api/remote';
import { Button, Dialog, EmptyView } from '@components';
import { useSelfHost } from '@hooks/persisted/useSelfHost';
import { backgroundTasks } from '@services/backgroundTasks';
import { getString } from '@i18n/translations';
import { ThemeColors } from '@theme/types';
import { fetchTimeout } from '@utils/fetch/fetch';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { HelperText, TextInput } from 'react-native-paper';
import {
  DEFAULT_BACKUP_OPTIONS,
  hasSelectedBackupOption,
  type BackupOptions,
} from '@services/backup/options';
import { BackupOptionsList } from './BackupOptions';

enum BackupModal {
  SET_HOST,
  CONNECTED,
  CREATE_BACKUP,
  RESTORE_BACKUP,
}

interface SelfHostModalProps {
  visible: boolean;
  theme: ThemeColors;
  closeModal: () => void;
}

function CreateBackup({
  host,
  theme,
  setBackupModal,
  closeModal,
}: {
  host: string;
  theme: ThemeColors;
  setBackupModal: (backupModal: BackupModal) => void;
  closeModal: () => void;
}) {
  const [backupName, setBackupName] = useState('');
  const nameIsValid = isValidBackupName(backupName);
  const [options, setOptions] = useState<BackupOptions>({
    ...DEFAULT_BACKUP_OPTIONS,
  });

  return (
    <>
      <TextInput
        value={backupName}
        placeholder={getString('backupScreen.backupName')}
        onChangeText={setBackupName}
        mode="outlined"
        underlineColor={theme.outline}
        theme={{ colors: { ...theme } }}
        placeholderTextColor={theme.onSurfaceDisabled}
        error={!nameIsValid}
      />
      {!nameIsValid ? (
        <HelperText type="error">
          {getString('backupScreen.backupNameInvalidChar')}
        </HelperText>
      ) : null}
      <BackupOptionsList
        onChange={setOptions}
        options={options}
        theme={theme}
      />
      <View style={styles.footerContainer}>
        <Button
          disabled={
            backupName.trim().length === 0 ||
            !nameIsValid ||
            !hasSelectedBackupOption(options)
          }
          title={getString('common.ok')}
          onPress={() => {
            closeModal();
            backgroundTasks.enqueue({
              name: 'SELF_HOST_BACKUP',
              data: {
                host,
                backupFolder: backupName.trim() + '.backup',
                options,
              },
            });
          }}
        />
        <Button
          title={getString('common.cancel')}
          onPress={() => setBackupModal(BackupModal.CONNECTED)}
        />
      </View>
    </>
  );
}

function RestoreBackup({
  host,
  theme,
  setBackupModal,
  closeModal,
}: {
  host: string;
  theme: ThemeColors;
  setBackupModal: (backupModal: BackupModal) => void;
  closeModal: () => void;
}) {
  const [backupList, setBackupList] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    list(host)
      .then(items => {
        if (!cancelled) {
          setBackupList(items.filter(item => item.endsWith('.backup')));
        }
      })
      .catch((e: any) => {
        if (!cancelled) {
          setLoadError(
            getString('backupScreen.remote.loadBackupsFailed', {
              error: e.message,
            }),
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [host]);

  const emptyComponent = useCallback(() => {
    if (loading) {
      return (
        <ActivityIndicator
          style={styles.loading}
          size="large"
          color={theme.primary}
        />
      );
    }
    return (
      <EmptyView
        description={loadError ?? getString('backupScreen.noBackupFound')}
        theme={theme}
      />
    );
  }, [theme, loading, loadError]);

  return (
    <>
      <Dialog.ScrollArea>
        <FlatList
          contentContainerStyle={styles.backupList}
          data={backupList}
          keyExtractor={(item, index) => item + '_' + index}
          renderItem={({ item }) => (
            <Button
              mode="outlined"
              style={styles.btnOutline}
              onPress={() => {
                closeModal();
                backgroundTasks.enqueue({
                  name: 'SELF_HOST_RESTORE',
                  data: {
                    host,
                    backupFolder: item,
                  },
                });
              }}
            >
              <Text style={{ color: theme.primary }}>
                {item.replace(/\.backup$/, ' ')}
              </Text>
            </Button>
          )}
          ListEmptyComponent={emptyComponent}
        />
      </Dialog.ScrollArea>
      <View style={styles.footerContainer}>
        <Button
          title={getString('common.cancel')}
          onPress={() => setBackupModal(BackupModal.CONNECTED)}
        />
      </View>
    </>
  );
}

function SetHost({
  host,
  setHost,
  theme,
  setBackupModal,
}: {
  host: string;
  setHost: (
    value:
      | string
      | ((current: string | undefined) => string | undefined)
      | undefined,
  ) => void;
  theme: ThemeColors;
  setBackupModal: (backupModal: BackupModal) => void;
}) {
  const [error, setError] = useState('');
  const [fetching, setFetching] = useState(false);
  return (
    <>
      <TextInput
        value={host}
        placeholder={getString('backupScreen.remote.host')}
        onChangeText={setHost}
        mode="outlined"
        underlineColor={theme.outline}
        theme={{ colors: { ...theme } }}
        placeholderTextColor={theme.onSurfaceDisabled}
        disabled={fetching}
      />
      {error ? (
        <Text style={[styles.error, { color: theme.error }]}>{error}</Text>
      ) : null}
      <View style={styles.footerContainer}>
        <Button
          disabled={host.trim().length === 0 || fetching}
          title={getString('common.ok')}
          onPress={() => {
            setError('');
            setFetching(true);
            fetchTimeout(host, {}, 2000)
              .then(res => res.json())
              .then(data => {
                if (data.name === 'LNReader') {
                  setBackupModal(BackupModal.CONNECTED);
                } else {
                  throw new Error(getString('backupScreen.remote.unknownHost'));
                }
              })
              .catch((e: any) => {
                setError(e.message);
              })
              .finally(() => {
                setFetching(false);
              });
          }}
        />
      </View>
    </>
  );
}

function Connected({
  theme,
  setBackupModal,
}: {
  theme: ThemeColors;
  setBackupModal: (backupModal: BackupModal) => void;
}) {
  return (
    <>
      <Button
        title={getString('common.backup')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={() => setBackupModal(BackupModal.CREATE_BACKUP)}
      />
      <Button
        title={getString('common.restore')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={() => setBackupModal(BackupModal.RESTORE_BACKUP)}
      />
      <Button
        title={getString('common.cancel')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={() => setBackupModal(BackupModal.SET_HOST)}
      />
    </>
  );
}

export default function SelfHostModal({
  visible,
  theme,
  closeModal,
}: SelfHostModalProps) {
  const [backupModal, setBackupModal] = useState(BackupModal.SET_HOST);
  const { host, setHost } = useSelfHost();

  const renderModal = () => {
    switch (backupModal) {
      case BackupModal.SET_HOST:
        return (
          <SetHost
            host={host}
            setHost={setHost}
            theme={theme}
            setBackupModal={setBackupModal}
          />
        );
      case BackupModal.CONNECTED:
        return <Connected theme={theme} setBackupModal={setBackupModal} />;
      case BackupModal.CREATE_BACKUP:
        return (
          <CreateBackup
            host={host}
            closeModal={closeModal}
            setBackupModal={setBackupModal}
            theme={theme}
          />
        );
      case BackupModal.RESTORE_BACKUP:
        return (
          <RestoreBackup
            host={host}
            closeModal={closeModal}
            setBackupModal={setBackupModal}
            theme={theme}
          />
        );
    }
  };

  return (
    <Dialog.Root visible={visible} onDismiss={closeModal}>
      <Dialog.Title>{getString('backupScreen.remote.backup')}</Dialog.Title>
      <Dialog.Content>{renderModal()}</Dialog.Content>
    </Dialog.Root>
  );
}

const styles = StyleSheet.create({
  avatar: {
    borderRadius: 40,
    height: 40,
    width: 40,
  },
  backupList: {
    flexGrow: 1,
    paddingBottom: 8,
    paddingHorizontal: 4,
  },
  btnOutline: {
    borderWidth: 1,
    marginVertical: 4,
  },
  error: {
    fontSize: 16,
    marginTop: 8,
  },
  footerContainer: {
    flexDirection: 'row-reverse',
    marginTop: 24,
  },
  loading: {
    marginVertical: 24,
  },
  loadingContent: {
    borderRadius: 16,
    width: '100%',
  },
});
