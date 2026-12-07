import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { TextInput } from 'react-native-paper';
import dayjs from 'dayjs';
import {
  Button,
  ConfirmationDialog,
  Dialog,
  EmptyView,
  IconButtonV2,
} from '@components';
import { useAppSettings } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import {
  DEFAULT_BACKUP_OPTIONS,
  hasSelectedBackupOption,
  type BackupOptions,
} from '@services/backup/options';
import type { ThemeColors } from '@theme/types';
import { formatDate } from '@utils/dateFormat';
import { showToast } from '@utils/showToast';
import { BackupOptionsList } from './BackupOptions';

export interface RemoteBackupListItem {
  id: string;
  name: string;
  lastModified?: string;
  size?: number;
}

export const formatBackupSize = (bytes?: number): string | undefined => {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return undefined;
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
};

export const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const stripZipExtension = (name: string): string =>
  name.replace(/\.zip$/i, '');

export function RemoteConnectedStep({
  theme,
  onBackup,
  onRestore,
  onEditConfig,
  onDisconnect,
}: {
  theme: ThemeColors;
  onBackup: () => void;
  onRestore: () => void;
  onEditConfig: () => void;
  onDisconnect: () => void;
}) {
  return (
    <>
      <Button
        title={getString('common.backup')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={onBackup}
      />
      <Button
        title={getString('common.restore')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={onRestore}
      />
      <Button
        title={getString('backupScreen.editConfiguration')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={onEditConfig}
      />
      <Button
        title={getString('backupScreen.disconnect')}
        style={[styles.btnOutline, { borderColor: theme.outline }]}
        onPress={onDisconnect}
      />
    </>
  );
}

export function RemoteCreateBackupStep({
  theme,
  onCancel,
  onConfirm,
}: {
  theme: ThemeColors;
  onCancel: () => void;
  onConfirm: (backupName: string, options: BackupOptions) => void;
}) {
  const [backupName, setBackupName] = useState(
    () => `lnreader_backup_${dayjs().format('YYYY-MM-DD_HH_mm')}`,
  );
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
      />
      <BackupOptionsList
        onChange={setOptions}
        options={options}
        theme={theme}
      />
      <View style={styles.footerContainer}>
        <Button
          disabled={
            backupName.trim().length === 0 || !hasSelectedBackupOption(options)
          }
          title={getString('common.backup')}
          onPress={() => onConfirm(backupName.trim(), options)}
        />
        <Button title={getString('common.cancel')} onPress={onCancel} />
      </View>
    </>
  );
}

export function RemoteRestoreBackupStep({
  theme,
  loadBackups,
  loadErrorKey,
  deleteErrorKey,
  onDelete,
  onRestore,
  onCancel,
}: {
  theme: ThemeColors;
  loadBackups: () => Promise<RemoteBackupListItem[]>;
  loadErrorKey:
    | 'backupScreen.webdav.loadBackupsFailed'
    | 'backupScreen.s3.loadBackupsFailed';
  deleteErrorKey:
    | 'backupScreen.webdav.deleteFailed'
    | 'backupScreen.s3.deleteFailed';
  onDelete: (item: RemoteBackupListItem) => Promise<void>;
  onRestore: (item: RemoteBackupListItem) => void;
  onCancel: () => void;
}) {
  const [backupList, setBackupList] = useState<RemoteBackupListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [pendingDelete, setPendingDelete] =
    useState<RemoteBackupListItem | null>(null);
  const { dateFormat = 'default', relativeTimestamps = true } =
    useAppSettings();

  useEffect(() => {
    let cancelled = false;
    loadBackups()
      .then(items => {
        if (!cancelled) {
          setBackupList(items);
        }
      })
      .catch(error => {
        if (!cancelled) {
          setLoadError(
            getString(loadErrorKey, { error: getErrorMessage(error) }),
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
  }, [loadBackups, loadErrorKey]);

  const handleConfirmDelete = useCallback(async () => {
    if (!pendingDelete) {
      return;
    }
    try {
      await onDelete(pendingDelete);
      setBackupList(current =>
        current.filter(entry => entry.id !== pendingDelete.id),
      );
      showToast(getString('backupScreen.backupDeleted'));
    } catch (error) {
      showToast(getString(deleteErrorKey, { error: getErrorMessage(error) }));
    }
  }, [deleteErrorKey, onDelete, pendingDelete]);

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
  }, [loading, loadError, theme]);

  return (
    <>
      <Dialog.ScrollArea>
        <FlatList
          contentContainerStyle={styles.backupList}
          data={backupList}
          keyExtractor={item => item.id}
          renderItem={({ item }) => {
            const displayName = stripZipExtension(item.name);
            const parts: string[] = [];
            if (item.lastModified) {
              parts.push(
                formatDate(item.lastModified, dateFormat, relativeTimestamps),
              );
            }
            const formattedSize = formatBackupSize(item.size);
            if (formattedSize) {
              parts.push(formattedSize);
            }
            const subtitle = parts.join(' · ');

            return (
              <View style={[styles.backupRow, { borderColor: theme.outline }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={displayName}
                  android_ripple={{ color: theme.rippleColor }}
                  style={styles.backupRowMain}
                  onPress={() => onRestore(item)}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.backupRowTitle, { color: theme.primary }]}
                  >
                    {displayName}
                  </Text>
                  {subtitle ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.backupRowMeta,
                        { color: theme.onSurfaceVariant },
                      ]}
                    >
                      {subtitle}
                    </Text>
                  ) : null}
                </Pressable>
                <IconButtonV2
                  name="delete-outline"
                  color={theme.error}
                  size={22}
                  theme={theme}
                  onPress={() => setPendingDelete(item)}
                />
              </View>
            );
          }}
          ListEmptyComponent={emptyComponent}
        />
      </Dialog.ScrollArea>
      <View style={styles.footerContainer}>
        <Button title={getString('common.cancel')} onPress={onCancel} />
      </View>
      <ConfirmationDialog
        visible={pendingDelete !== null}
        title={getString('backupScreen.deleteBackupTitle')}
        message={
          pendingDelete
            ? getString('backupScreen.deleteBackupMessage', {
                name: stripZipExtension(pendingDelete.name),
              })
            : undefined
        }
        confirmLabel={getString('common.delete')}
        onConfirm={handleConfirmDelete}
        onDismiss={() => setPendingDelete(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  backupList: {
    flexGrow: 1,
    paddingBottom: 8,
    paddingHorizontal: 4,
  },
  backupRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    marginVertical: 4,
    overflow: 'hidden',
    paddingLeft: 12,
    paddingRight: 4,
  },
  backupRowMain: {
    flex: 1,
    paddingVertical: 10,
  },
  backupRowMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  backupRowTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  btnOutline: {
    borderWidth: 1,
    marginVertical: 4,
  },
  footerContainer: {
    flexDirection: 'row-reverse',
    marginTop: 16,
  },
  loading: {
    marginVertical: 24,
  },
});
