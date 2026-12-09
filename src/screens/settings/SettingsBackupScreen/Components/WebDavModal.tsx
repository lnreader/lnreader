import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import {
  DEFAULT_WEBDAV_REMOTE_PATH,
  deleteBackup,
  listBackups,
  testConnection,
} from '@api/webdav';
import type { WebDavConfig, WebDavStoredConfig } from '@api/webdav/types';
import { Button, ConfirmationDialog, Dialog } from '@components';
import {
  getWebDavConfig,
  useWebDavBackup,
} from '@hooks/persisted/useWebDavBackup';
import { getString } from '@i18n/translations';
import { backgroundTasks } from '@services/backgroundTasks';
import type { BackupOptions } from '@services/backup/options';
import type { ThemeColors } from '@theme/types';
import {
  getErrorMessage,
  RemoteConnectedStep,
  RemoteCreateBackupStep,
  RemoteRestoreBackupStep,
  type RemoteBackupListItem,
} from './RemoteBackupSteps';

enum WebDavStep {
  CONFIGURE,
  CONNECTED,
  CREATE_BACKUP,
  RESTORE_BACKUP,
}

interface WebDavModalProps {
  visible: boolean;
  theme: ThemeColors;
  closeModal: () => void;
}

function ConfigureWebDav({
  initialConfig,
  loadPassword,
  theme,
  canCancelToConnected,
  onSaved,
  onCancel,
}: {
  initialConfig?: WebDavStoredConfig;
  loadPassword: () => Promise<string>;
  theme: ThemeColors;
  canCancelToConnected: boolean;
  onSaved: (config: WebDavConfig) => Promise<void>;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState(initialConfig?.url ?? '');
  const [remotePath, setRemotePath] = useState(
    initialConfig?.remotePath ?? DEFAULT_WEBDAV_REMOTE_PATH,
  );
  const [username, setUsername] = useState(initialConfig?.username ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmingHttp, setConfirmingHttp] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    loadPassword()
      .then(savedPassword => {
        if (active) {
          setPassword(savedPassword);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [loadPassword]);

  const runConnect = async () => {
    setError('');
    setTesting(true);
    const candidate: WebDavConfig = {
      url: url.trim(),
      remotePath: remotePath.trim() || DEFAULT_WEBDAV_REMOTE_PATH,
      username: username.trim(),
      password,
    };
    try {
      await testConnection(candidate);
      await onSaved(candidate);
    } catch (err) {
      setError(
        getString('backupScreen.webdav.connectionFailed', {
          error: getErrorMessage(err),
        }),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = () => {
    if (/^http:\/\//i.test(url.trim())) {
      setConfirmingHttp(true);
      return;
    }
    void runConnect();
  };

  return (
    <>
      <Dialog.ScrollArea>
        <ScrollView
          contentContainerStyle={styles.formScroll}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          <TextInput
            value={url}
            label={getString('backupScreen.webdav.serverUrl')}
            placeholder="https://cloud.example.com/remote.php/dav/files/user"
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            mode="outlined"
            underlineColor={theme.outline}
            theme={{ colors: { ...theme } }}
            placeholderTextColor={theme.onSurfaceDisabled}
            disabled={testing}
          />
          <TextInput
            value={remotePath}
            label={getString('backupScreen.webdav.remotePath')}
            placeholder={DEFAULT_WEBDAV_REMOTE_PATH}
            onChangeText={setRemotePath}
            autoCapitalize="none"
            autoCorrect={false}
            mode="outlined"
            underlineColor={theme.outline}
            theme={{ colors: { ...theme } }}
            placeholderTextColor={theme.onSurfaceDisabled}
            disabled={testing}
          />
          <TextInput
            value={username}
            label={getString('backupScreen.webdav.username')}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            mode="outlined"
            underlineColor={theme.outline}
            theme={{ colors: { ...theme } }}
            placeholderTextColor={theme.onSurfaceDisabled}
            disabled={testing}
          />
          <TextInput
            value={password}
            label={getString('backupScreen.webdav.password')}
            onChangeText={setPassword}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={!showPassword}
            mode="outlined"
            underlineColor={theme.outline}
            theme={{ colors: { ...theme } }}
            placeholderTextColor={theme.onSurfaceDisabled}
            disabled={testing}
            right={
              <TextInput.Icon
                icon={showPassword ? 'eye-off' : 'eye'}
                color={theme.onSurfaceVariant}
                onPress={() => setShowPassword(prev => !prev)}
              />
            }
          />
          {error ? (
            <Text style={[styles.error, { color: theme.error }]}>{error}</Text>
          ) : null}
        </ScrollView>
      </Dialog.ScrollArea>
      <View style={styles.footerContainer}>
        <Button
          disabled={url.trim().length === 0 || testing}
          title={getString('backupScreen.connect')}
          onPress={handleConnect}
        />
        {canCancelToConnected ? (
          <Button
            disabled={testing}
            title={getString('common.cancel')}
            onPress={onCancel}
          />
        ) : null}
      </View>
      <ConfirmationDialog
        visible={confirmingHttp}
        title={getString('backupScreen.insecureConnectionTitle')}
        message={getString('backupScreen.insecureConnectionMessage')}
        confirmLabel={getString('backupScreen.connectAnyway')}
        onDismiss={() => setConfirmingHttp(false)}
        onConfirm={() => {
          setConfirmingHttp(false);
          void runConnect();
        }}
      />
    </>
  );
}

const formatHostSubtitle = (
  config?: WebDavStoredConfig,
): string | undefined => {
  if (!config?.url) {
    return undefined;
  }
  try {
    const parsed = new URL(config.url);
    return `${parsed.host} · ${config.remotePath || DEFAULT_WEBDAV_REMOTE_PATH}`;
  } catch {
    return config.url;
  }
};

export default function WebDavModal({
  visible,
  theme,
  closeModal,
}: WebDavModalProps) {
  const { config, isConfigured, loadPassword, saveConfig, clearConfig } =
    useWebDavBackup();
  const [step, setStep] = useState<WebDavStep>(() =>
    isConfigured ? WebDavStep.CONNECTED : WebDavStep.CONFIGURE,
  );

  useEffect(() => {
    if (visible) {
      // oxlint-disable-next-line react/set-state-in-effect
      setStep(isConfigured ? WebDavStep.CONNECTED : WebDavStep.CONFIGURE);
    }
  }, [visible, isConfigured]);

  const handleSaved = useCallback(
    async (nextConfig: WebDavConfig) => {
      await saveConfig(nextConfig);
      setStep(WebDavStep.CONNECTED);
    },
    [saveConfig],
  );

  const handleDisconnect = useCallback(async () => {
    await clearConfig();
    setStep(WebDavStep.CONFIGURE);
  }, [clearConfig]);

  const configVersion = config?.configVersion;

  const handleCreateBackup = useCallback(
    (backupName: string, options: BackupOptions) => {
      if (configVersion === undefined) {
        return;
      }
      closeModal();
      backgroundTasks.enqueue({
        name: 'WEBDAV_BACKUP',
        data: { backupName, options, configVersion },
      });
    },
    [closeModal, configVersion],
  );

  const handleLoadBackups = useCallback(async (): Promise<
    RemoteBackupListItem[]
  > => {
    const fullConfig = await getWebDavConfig();
    if (!fullConfig) {
      throw new Error(getString('backupScreen.webdav.notConfigured'));
    }
    const items = await listBackups(fullConfig);
    return items.map(item => ({
      id: item.remotePath,
      name: item.name,
      lastModified: item.lastModified,
      size: item.size,
    }));
  }, []);

  const handleDeleteBackup = useCallback(async (item: RemoteBackupListItem) => {
    const fullConfig = await getWebDavConfig();
    if (!fullConfig) {
      throw new Error(getString('backupScreen.webdav.notConfigured'));
    }
    await deleteBackup(fullConfig, item.id);
  }, []);

  const handleRestore = useCallback(
    (item: RemoteBackupListItem) => {
      if (configVersion === undefined) {
        return;
      }
      closeModal();
      backgroundTasks.enqueue({
        name: 'WEBDAV_RESTORE',
        data: { remotePath: item.id, configVersion },
      });
    },
    [closeModal, configVersion],
  );

  const subtitle =
    step !== WebDavStep.CONFIGURE ? formatHostSubtitle(config) : undefined;

  const renderStep = () => {
    switch (step) {
      case WebDavStep.CONFIGURE:
        return (
          <ConfigureWebDav
            initialConfig={config}
            loadPassword={loadPassword}
            theme={theme}
            canCancelToConnected={isConfigured}
            onSaved={handleSaved}
            onCancel={() => setStep(WebDavStep.CONNECTED)}
          />
        );
      case WebDavStep.CONNECTED:
        return (
          <RemoteConnectedStep
            theme={theme}
            onBackup={() => setStep(WebDavStep.CREATE_BACKUP)}
            onRestore={() => setStep(WebDavStep.RESTORE_BACKUP)}
            onEditConfig={() => setStep(WebDavStep.CONFIGURE)}
            onDisconnect={handleDisconnect}
          />
        );
      case WebDavStep.CREATE_BACKUP:
        return (
          <RemoteCreateBackupStep
            theme={theme}
            onCancel={() => setStep(WebDavStep.CONNECTED)}
            onConfirm={handleCreateBackup}
          />
        );
      case WebDavStep.RESTORE_BACKUP:
        return (
          <RemoteRestoreBackupStep
            theme={theme}
            loadBackups={handleLoadBackups}
            loadErrorKey="backupScreen.webdav.loadBackupsFailed"
            deleteErrorKey="backupScreen.webdav.deleteFailed"
            onDelete={handleDeleteBackup}
            onRestore={handleRestore}
            onCancel={() => setStep(WebDavStep.CONNECTED)}
          />
        );
    }
  };

  return (
    <Dialog.Root visible={visible} onDismiss={closeModal}>
      <Dialog.Header>
        <Dialog.Title>
          {getString('backupScreen.webdav.backupTitle')}
        </Dialog.Title>
        {subtitle ? (
          <Text
            numberOfLines={1}
            style={[styles.subtitle, { color: theme.onSurfaceVariant }]}
          >
            {subtitle}
          </Text>
        ) : null}
      </Dialog.Header>
      <Dialog.Content>{renderStep()}</Dialog.Content>
    </Dialog.Root>
  );
}

const styles = StyleSheet.create({
  error: {
    fontSize: 14,
    marginTop: 8,
  },
  footerContainer: {
    flexDirection: 'row-reverse',
    marginTop: 16,
  },
  formScroll: {
    gap: 10,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 4,
  },
});
