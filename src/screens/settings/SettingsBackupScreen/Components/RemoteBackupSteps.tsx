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
import { Button, ConfirmationDialog, Dialog, IconButtonV2 } from '@components';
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
  onBackup,
  onRestore,
  onEditConfig,
  onDisconnect,
  disconnectLabel = getString('backupScreen.disconnect'),
}: {
  onBackup: () => void;
  onRestore: () => void;
  onEditConfig?: () => void;
  onDisconnect: () => void;
  disconnectLabel?: string;
}) {
  return (
    <>
      <View style={styles.connectedActions}>
        <Button
          mode="outlined"
          title={getString('common.backup')}
          onPress={onBackup}
        />
        <Button
          mode="outlined"
          title={getString('common.restore')}
          onPress={onRestore}
        />
      </View>
      <Dialog.Actions style={styles.actions}>
        {onEditConfig ? (
          <Dialog.Action
            title={getString('backupScreen.editConfiguration')}
            onPress={onEditConfig}
          />
        ) : null}
        <Dialog.Action title={disconnectLabel} onPress={onDisconnect} />
      </Dialog.Actions>
    </>
  );
}

export function RemoteCreateBackupStep({
  theme,
  onCancel,
  onConfirm,
  preparing = false,
}: {
  theme: ThemeColors;
  onCancel: () => void;
  onConfirm: (backupName: string, options: BackupOptions) => void;
  preparing?: boolean;
}) {
  const [backupName, setBackupName] = useState(
    () => `lnreader_backup_${Date.now()}`,
  );
  const [options, setOptions] = useState<BackupOptions>({
    ...DEFAULT_BACKUP_OPTIONS,
  });

  return (
    <>
      <TextInput
        value={backupName}
        label={getString('backupScreen.backupName')}
        accessibilityLabel={getString('backupScreen.backupName')}
        onChangeText={setBackupName}
        mode="outlined"
        theme={{
          colors: {
            ...theme,
            background: theme.surfaceContainerHigh ?? theme.surface,
          },
        }}
        disabled={preparing}
      />
      <BackupOptionsList
        disabled={preparing}
        onChange={setOptions}
        options={options}
        theme={theme}
      />
      <Dialog.Actions style={styles.actions}>
        <Dialog.Action
          disabled={preparing}
          title={getString('common.cancel')}
          onPress={onCancel}
        />
        <Dialog.Action
          disabled={
            preparing ||
            backupName.trim().length === 0 ||
            !hasSelectedBackupOption(options)
          }
          loading={preparing}
          title={getString('common.backup')}
          onPress={() => onConfirm(backupName.trim(), options)}
        />
      </Dialog.Actions>
    </>
  );
}

export function RemoteRestoreBackupStep<Item extends RemoteBackupListItem>({
  theme,
  loadBackups,
  loadErrorKey,
  deleteErrorKey,
  onDelete,
  onRestore,
  onCancel,
  displayName = stripZipExtension,
}: {
  theme: ThemeColors;
  loadBackups: () => Promise<Item[]>;
  loadErrorKey:
    | 'backupScreen.webdav.loadBackupsFailed'
    | 'backupScreen.s3.loadBackupsFailed'
    | 'backupScreen.drive.loadBackupsFailed';
  onRestore: (item: Item) => void;
  onCancel: () => void;
  displayName?: (name: string) => string;
} & (
  | {
      onDelete: (item: Item) => Promise<void>;
      deleteErrorKey:
        | 'backupScreen.webdav.deleteFailed'
        | 'backupScreen.s3.deleteFailed';
    }
  | { onDelete?: undefined; deleteErrorKey?: undefined }
)) {
  const [backupList, setBackupList] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [pendingDelete, setPendingDelete] = useState<Item | null>(null);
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
    if (!pendingDelete || !onDelete) {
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

  return (
    <>
      <Dialog.ScrollArea>
        <FlatList
          contentContainerStyle={styles.backupList}
          data={backupList}
          keyExtractor={item => item.id}
          renderItem={({ item }) => {
            const name = displayName(item.name);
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
                  accessibilityLabel={subtitle ? `${name}, ${subtitle}` : name}
                  android_ripple={{ color: theme.rippleColor }}
                  style={styles.backupRowMain}
                  onPress={() => onRestore(item)}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.backupRowTitle, { color: theme.primary }]}
                  >
                    {name}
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
                {onDelete ? (
                  <IconButtonV2
                    name="delete-outline"
                    color={theme.error}
                    size={22}
                    theme={theme}
                    onPress={() => setPendingDelete(item)}
                  />
                ) : null}
              </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.restoreStatus}>
              {loading ? (
                <ActivityIndicator size="large" color={theme.primary} />
              ) : (
                <Text
                  style={[styles.statusText, { color: theme.onSurfaceVariant }]}
                >
                  {loadError ?? getString('backupScreen.noBackupFound')}
                </Text>
              )}
            </View>
          }
        />
      </Dialog.ScrollArea>
      <Dialog.Actions style={styles.actions}>
        <Dialog.Action title={getString('common.cancel')} onPress={onCancel} />
      </Dialog.Actions>
      {pendingDelete ? (
        <ConfirmationDialog
          visible
          title={getString('backupScreen.deleteBackupTitle')}
          message={getString('backupScreen.deleteBackupMessage', {
            name: displayName(pendingDelete.name),
          })}
          confirmLabel={getString('common.delete')}
          onConfirm={handleConfirmDelete}
          onDismiss={() => setPendingDelete(null)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  actions: { marginTop: 0 },
  backupList: {
    flexGrow: 1,
    gap: 8,
    paddingHorizontal: 24,
    paddingVertical: 8,
  },
  backupRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  backupRowMain: {
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  backupRowMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  backupRowTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  connectedActions: {
    gap: 8,
  },
  restoreStatus: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 64,
    paddingVertical: 12,
  },
  statusText: { textAlign: 'center' },
});
