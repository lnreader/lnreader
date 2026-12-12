import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import {
  GoogleSignin,
  type User,
  isCancelledResponse,
  isErrorWithCode,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import * as Clipboard from 'expo-clipboard';
import { Dialog } from '@components';
import { getString } from '@i18n/translations';
import { DRIVE_ROOT_FOLDER_NAME, getBackups, makeDir } from '@api/drive';
import { backgroundTasks } from '@services/backgroundTasks';
import type { BackupOptions } from '@services/backup/options';
import type { ThemeColors } from '@theme/types';
import { showToast } from '@utils/showToast';
import {
  getErrorMessage,
  RemoteConnectedStep,
  RemoteCreateBackupStep,
  RemoteRestoreBackupStep,
} from './RemoteBackupSteps';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const BACKUP_SUFFIX = '.backup';

const loadDriveBackups = async () =>
  (await getBackups()).map(file => ({
    id: file.id,
    name: file.name,
    lastModified: file.createdTime,
    file,
  }));

const stripBackupSuffix = (name: string) => name.replace(/\.backup$/, '');

type DriveStep = 'account' | 'create' | 'restore';

interface GoogleDriveModalProps {
  visible: boolean;
  theme: ThemeColors;
  closeModal: () => void;
}

export default function GoogleDriveModal({
  visible,
  theme,
  closeModal,
}: GoogleDriveModalProps) {
  const [step, setStep] = useState<DriveStep>('account');
  const [user, setUser] = useState<User | null>(null);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    GoogleSignin.configure({ scopes: [DRIVE_SCOPE] });
    if (GoogleSignin.hasPreviousSignIn()) {
      const localUser = GoogleSignin.getCurrentUser();
      if (localUser?.scopes.includes(DRIVE_SCOPE)) {
        // oxlint-disable-next-line react/set-state-in-effect
        setUser(localUser);
      }
    }
  }, []);

  const signIn = async () => {
    try {
      await GoogleSignin.hasPlayServices();
      let response = await GoogleSignin.signIn();
      if (isCancelledResponse(response)) {
        return;
      }
      // Google's consent screen can grant sign-in without Drive access.
      if (!response.data.scopes.includes(DRIVE_SCOPE)) {
        const granted = await GoogleSignin.addScopes({ scopes: [DRIVE_SCOPE] });
        if (!granted || isCancelledResponse(granted)) {
          await GoogleSignin.signOut();
          showToast(getString('backupScreen.drive.permissionRequired'));
          return;
        }
        response = granted;
      }
      setUser(response.data);
    } catch (error) {
      if (
        isErrorWithCode(error) &&
        (error.code === statusCodes.SIGN_IN_CANCELLED ||
          error.code === statusCodes.IN_PROGRESS)
      ) {
        return;
      }
      const message = isErrorWithCode(error)
        ? `${error.message} (${error.code})`
        : getErrorMessage(error);
      showToast(
        getString('backupScreen.drive.signInFailed', { error: message }),
      );
    }
  };

  const signOut = async () => {
    try {
      await GoogleSignin.signOut();
      setUser(null);
    } catch (error) {
      showToast(getErrorMessage(error));
    }
  };

  const backToAccount = () => setStep('account');
  const dismiss = () => {
    if (!preparing) {
      backToAccount();
      closeModal();
    }
  };

  const createBackup = async (name: string, options: BackupOptions) => {
    setPreparing(true);
    try {
      const root = await makeDir(DRIVE_ROOT_FOLDER_NAME);
      const backupFolder = await makeDir(name + BACKUP_SUFFIX, root.id);
      backToAccount();
      closeModal();
      backgroundTasks.enqueue({
        name: 'DRIVE_BACKUP',
        data: { backupFolder, options },
      });
    } catch (error) {
      showToast(
        getString('backupScreen.drive.prepareFailed', {
          error: getErrorMessage(error),
        }),
      );
    } finally {
      setPreparing(false);
    }
  };

  const email = user?.user.email;
  const copyEmail = async () => {
    if (email && (await Clipboard.setStringAsync(email))) {
      showToast(getString('common.copiedToClipboard', { name: email }));
    }
  };

  const renderStep = () => {
    switch (step) {
      case 'create':
        return (
          <Dialog.Content>
            <RemoteCreateBackupStep
              theme={theme}
              onCancel={backToAccount}
              onConfirm={createBackup}
              preparing={preparing}
            />
          </Dialog.Content>
        );
      case 'restore':
        return (
          <Dialog.Content>
            <RemoteRestoreBackupStep
              theme={theme}
              loadBackups={loadDriveBackups}
              loadErrorKey="backupScreen.drive.loadBackupsFailed"
              displayName={stripBackupSuffix}
              onRestore={({ file }) => {
                dismiss();
                backgroundTasks.enqueue({ name: 'DRIVE_RESTORE', data: file });
              }}
              onCancel={backToAccount}
            />
          </Dialog.Content>
        );
      case 'account':
        return user ? (
          <Dialog.Content>
            <RemoteConnectedStep
              onBackup={() => setStep('create')}
              onRestore={() => setStep('restore')}
              onDisconnect={signOut}
              disconnectLabel={getString('common.signOut')}
            />
          </Dialog.Content>
        ) : (
          <Dialog.Actions style={styles.actions}>
            <Dialog.Action
              title={getString('common.cancel')}
              onPress={dismiss}
            />
            <Dialog.Action
              title={getString('common.signIn')}
              onPress={signIn}
            />
          </Dialog.Actions>
        );
    }
  };

  return (
    <Dialog.Root visible={visible} onDismiss={dismiss}>
      <Dialog.Header style={styles.header}>
        <Dialog.Title>
          {getString(
            step === 'create'
              ? 'backupScreen.createBackup'
              : step === 'restore'
                ? 'backupScreen.restoreBackup'
                : 'backupScreen.drive.googleDriveBackup',
          )}
        </Dialog.Title>
        {email ? (
          <Dialog.Description onLongPress={copyEmail}>
            {email}
          </Dialog.Description>
        ) : (
          <Dialog.Description>
            {getString('backupScreen.googeDriveDesc')}
          </Dialog.Description>
        )}
      </Dialog.Header>
      {renderStep()}
    </Dialog.Root>
  );
}

const styles = StyleSheet.create({
  actions: { marginTop: 0 },
  header: { gap: 4 },
});
