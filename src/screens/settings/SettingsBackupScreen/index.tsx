import { useAppSettings, useTheme } from '@hooks/persisted';
import { Appbar, List, SafeAreaView } from '@components';
import { useBoolean } from '@hooks';
import { BackupSettingsScreenProps } from '@navigators/types';
import GoogleDriveModal from './Components/GoogleDriveModal';
import S3Modal from './Components/S3Modal';
import SelfHostModal from './Components/SelfHostModal';
import WebDavModal from './Components/WebDavModal';
import { useS3Backup } from '@hooks/persisted/useS3Backup';
import { useWebDavBackup } from '@hooks/persisted/useWebDavBackup';
import {
  backgroundTasks,
  configureAutomaticBackups,
  getAutomaticBackupIntervalSettingsUpdate,
  getDefaultAutomaticBackupMaxCount,
  resolveAutomaticBackupMaxCount,
  type AutomaticBackupInterval,
  type AutomaticBackupMaxCount,
} from '@services/backgroundTasks';
import { ScrollView } from 'react-native-gesture-handler';
import { getString } from '@i18n/translations';
import { StyleSheet } from 'react-native';
import dayjs from 'dayjs';
import NativeFile from '@modules/native-file';
import { useState } from 'react';
import { Portal } from 'react-native-paper';
import {
  DEFAULT_BACKUP_OPTIONS,
  resolveAutomaticBackupOptions,
  type BackupOptions,
} from '@services/backup/options';
import { BackupOptionsDialog } from './Components/BackupOptions';
import AutomaticBackupDialog, {
  AUTOMATIC_BACKUP_LABELS,
} from './Components/AutomaticBackupDialog';
import AutomaticBackupMaxCountDialog, {
  getAutomaticBackupMaxCountLabel,
} from './Components/AutomaticBackupMaxCountDialog';
import { showToast } from '@utils/showToast';

const BackupSettings = ({ navigation }: BackupSettingsScreenProps) => {
  const theme = useTheme();
  const {
    automaticBackupIntervalHours = 0,
    automaticBackupDirectoryName,
    automaticBackupDirectoryUri,
    automaticBackupMaxCount,
    automaticBackupOptions,
    lastAutomaticBackupAt,
    setAppSettings,
  } = useAppSettings();
  const defaultAutomaticBackupMaxCount = getDefaultAutomaticBackupMaxCount({
    automaticBackupIntervalHours,
    lastAutomaticBackupAt,
  });
  const resolvedAutomaticBackupMaxCount = resolveAutomaticBackupMaxCount(
    automaticBackupMaxCount,
    defaultAutomaticBackupMaxCount,
  );
  const [backupOptions, setBackupOptions] = useState<BackupOptions>({
    ...DEFAULT_BACKUP_OPTIONS,
  });
  const [editingAutomaticBackup, setEditingAutomaticBackup] = useState(false);
  const {
    value: backupOptionsVisible,
    setFalse: closeBackupOptions,
    setTrue: openBackupOptions,
  } = useBoolean();
  const automaticBackupDialog = useBoolean();
  const automaticBackupMaxCountDialog = useBoolean();
  const {
    value: googleDriveModalVisible,
    setFalse: closeGoogleDriveModal,
    setTrue: openGoogleDriveModal,
  } = useBoolean();

  const setAutomaticBackupInterval = async (
    intervalHours: AutomaticBackupInterval,
  ) => {
    try {
      await configureAutomaticBackups(
        intervalHours,
        automaticBackupDirectoryUri,
      );
      setAppSettings(
        getAutomaticBackupIntervalSettingsUpdate(intervalHours, {
          automaticBackupIntervalHours,
          automaticBackupMaxCount,
          lastAutomaticBackupAt,
        }),
      );
      automaticBackupDialog.setFalse();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    }
  };

  const selectAutomaticBackupDirectory = async () => {
    let directory: Awaited<ReturnType<typeof NativeFile.pickDirectory>>;
    try {
      directory = await NativeFile.pickDirectory();
    } catch {
      // Closing Android's directory picker intentionally keeps the old location.
      return;
    }

    try {
      if (automaticBackupIntervalHours !== 0) {
        await configureAutomaticBackups(
          automaticBackupIntervalHours,
          directory.uri,
        );
      }
      setAppSettings({
        automaticBackupDirectoryName: directory.name,
        automaticBackupDirectoryUri: directory.uri,
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    }
  };

  const createLocalBackup = () => {
    setBackupOptions({ ...DEFAULT_BACKUP_OPTIONS });
    setEditingAutomaticBackup(false);
    openBackupOptions();
  };

  const setAutomaticBackupMaxCount = (maxCount: AutomaticBackupMaxCount) => {
    setAppSettings({ automaticBackupMaxCount: maxCount });
    automaticBackupMaxCountDialog.setFalse();
  };

  const editAutomaticBackupOptions = () => {
    setBackupOptions(resolveAutomaticBackupOptions(automaticBackupOptions));
    setEditingAutomaticBackup(true);
    openBackupOptions();
  };

  const saveAutomaticBackupOptions = () => {
    setAppSettings({ automaticBackupOptions: backupOptions });
    closeBackupOptions();
  };

  const chooseLocalBackupDestination = async () => {
    closeBackupOptions();
    try {
      const filename = `lnreader_backup_${dayjs().format(
        'YYYY-MM-DD_HH_mm',
      )}.zip`;
      const destinationUri = await NativeFile.createDocument(
        filename,
        'application/zip',
      );
      backgroundTasks.enqueue({
        name: 'LOCAL_BACKUP',
        data: { destinationUri, options: backupOptions },
      });
    } catch {
      // Closing Android's document picker intentionally leaves the queue unchanged.
    }
  };

  const restoreLocalBackup = async () => {
    try {
      const sourceUri = await NativeFile.pickDocument('application/zip');
      backgroundTasks.enqueue({
        name: 'LOCAL_RESTORE',
        data: { sourceUri },
      });
    } catch {
      // Closing Android's document picker intentionally leaves the queue unchanged.
    }
  };

  const {
    value: selfHostModalVisible,
    setFalse: closeSelfHostModal,
    setTrue: openSelfHostModal,
  } = useBoolean();
  const {
    value: webDavModalVisible,
    setFalse: closeWebDavModal,
    setTrue: openWebDavModal,
  } = useBoolean();
  const {
    value: s3ModalVisible,
    setFalse: closeS3Modal,
    setTrue: openS3Modal,
  } = useBoolean();
  const { config: webDavConfig } = useWebDavBackup();
  const { config: s3Config } = useS3Backup();

  return (
    <SafeAreaView excludeTop>
      <Appbar
        mode="small"
        title={getString('common.backup')}
        handleGoBack={() => navigation.goBack()}
        theme={theme}
      />
      <ScrollView style={styles.paddingBottom}>
        <List.Section>
          <List.SubHeader theme={theme}>
            {getString('backupScreen.remoteBackup')}
          </List.SubHeader>
          <List.Item
            title={getString('backupScreen.selfHost')}
            description={getString('backupScreen.selfHostDesc')}
            theme={theme}
            onPress={openSelfHostModal}
          />

          <List.Item
            title={getString('backupScreen.googeDrive')}
            description={getString('backupScreen.googeDriveDesc')}
            theme={theme}
            onPress={openGoogleDriveModal}
          />
          <List.Item
            title={getString('backupScreen.webdav.title')}
            description={
              webDavConfig?.url || getString('backupScreen.webdav.description')
            }
            theme={theme}
            onPress={openWebDavModal}
          />
          <List.Item
            title={getString('backupScreen.s3.title')}
            description={
              s3Config?.bucket || getString('backupScreen.s3.description')
            }
            theme={theme}
            onPress={openS3Modal}
          />
          <List.SubHeader theme={theme}>
            {getString('backupScreen.localBackup')}
          </List.SubHeader>
          <List.Item
            title={getString('backupScreen.createBackup')}
            description={getString('backupScreen.createBackupDesc')}
            onPress={createLocalBackup}
            theme={theme}
          />
          <List.Item
            title={getString('backupScreen.restoreBackup')}
            description={getString('backupScreen.restoreBackupDesc')}
            onPress={restoreLocalBackup}
            theme={theme}
          />
          <List.Item
            title={getString('backupScreen.automaticBackupFrequency')}
            description={getString(
              AUTOMATIC_BACKUP_LABELS[automaticBackupIntervalHours],
            )}
            onPress={automaticBackupDialog.setTrue}
            theme={theme}
          />
          <List.Item
            title={getString('backupScreen.automaticBackupLocation')}
            description={
              automaticBackupDirectoryName ??
              `${NativeFile.ExternalDirectoryPath}/Backups`
            }
            onPress={selectAutomaticBackupDirectory}
            theme={theme}
          />
          <List.Item
            title={getString('backupScreen.automaticBackupMaxCount')}
            description={getAutomaticBackupMaxCountLabel(
              resolvedAutomaticBackupMaxCount,
            )}
            onPress={automaticBackupMaxCountDialog.setTrue}
            theme={theme}
          />
          <List.Item
            title={getString('backupScreen.automaticBackupContents')}
            onPress={editAutomaticBackupOptions}
            theme={theme}
          />
          {lastAutomaticBackupAt ? (
            <List.InfoItem
              title={getString('backupScreen.lastAutomaticBackup', {
                time: dayjs(lastAutomaticBackupAt).fromNow(),
              })}
              theme={theme}
            />
          ) : null}
        </List.Section>
      </ScrollView>
      <GoogleDriveModal
        visible={googleDriveModalVisible}
        theme={theme}
        closeModal={closeGoogleDriveModal}
      />
      <SelfHostModal
        theme={theme}
        visible={selfHostModalVisible}
        closeModal={closeSelfHostModal}
      />
      <WebDavModal
        theme={theme}
        visible={webDavModalVisible}
        closeModal={closeWebDavModal}
      />
      <S3Modal
        theme={theme}
        visible={s3ModalVisible}
        closeModal={closeS3Modal}
      />
      <BackupOptionsDialog
        automatic={editingAutomaticBackup}
        onCancel={closeBackupOptions}
        onChange={setBackupOptions}
        onConfirm={
          editingAutomaticBackup
            ? saveAutomaticBackupOptions
            : chooseLocalBackupDestination
        }
        options={backupOptions}
        theme={theme}
        visible={backupOptionsVisible}
      />
      <Portal>
        <AutomaticBackupDialog
          intervalHours={automaticBackupIntervalHours}
          visible={automaticBackupDialog.value}
          onCancel={automaticBackupDialog.setFalse}
          onSelect={setAutomaticBackupInterval}
        />
        <AutomaticBackupMaxCountDialog
          maxCount={resolvedAutomaticBackupMaxCount}
          visible={automaticBackupMaxCountDialog.value}
          onCancel={automaticBackupMaxCountDialog.setFalse}
          onSelect={setAutomaticBackupMaxCount}
        />
      </Portal>
    </SafeAreaView>
  );
};

export default BackupSettings;

const styles = StyleSheet.create({
  paddingBottom: { paddingBottom: 40 },
});
