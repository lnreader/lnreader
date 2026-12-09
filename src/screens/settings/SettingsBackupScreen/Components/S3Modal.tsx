import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from 'react-native-paper';
import {
  DEFAULT_S3_PREFIX,
  DEFAULT_S3_REGION,
  deleteBackup,
  listBackups,
  testConnection,
} from '@api/s3';
import type { S3Config, S3StoredConfig } from '@api/s3/types';
import { Button, ConfirmationDialog, Dialog, SwitchItem } from '@components';
import { getS3Config, useS3Backup } from '@hooks/persisted/useS3Backup';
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

enum S3Step {
  CONFIGURE,
  CONNECTED,
  CREATE_BACKUP,
  RESTORE_BACKUP,
}

interface S3ModalProps {
  visible: boolean;
  theme: ThemeColors;
  closeModal: () => void;
}

function ConfigureS3({
  initialConfig,
  loadSecretAccessKey,
  theme,
  canCancelToConnected,
  onSaved,
  onCancel,
}: {
  initialConfig?: S3StoredConfig;
  loadSecretAccessKey: () => Promise<string>;
  theme: ThemeColors;
  canCancelToConnected: boolean;
  onSaved: (config: S3Config) => Promise<void>;
  onCancel: () => void;
}) {
  const [endpoint, setEndpoint] = useState(initialConfig?.endpoint ?? '');
  const [region, setRegion] = useState(
    initialConfig?.region ?? DEFAULT_S3_REGION,
  );
  const [bucket, setBucket] = useState(initialConfig?.bucket ?? '');
  const [prefix, setPrefix] = useState(
    initialConfig?.prefix ?? DEFAULT_S3_PREFIX,
  );
  const [accessKeyId, setAccessKeyId] = useState(
    initialConfig?.accessKeyId ?? '',
  );
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [forcePathStyle, setForcePathStyle] = useState(
    initialConfig?.forcePathStyle ?? true,
  );
  const [showSecret, setShowSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmingHttp, setConfirmingHttp] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    loadSecretAccessKey()
      .then(savedSecret => {
        if (active) {
          setSecretAccessKey(savedSecret);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [loadSecretAccessKey]);

  const canConnect =
    endpoint.trim().length > 0 &&
    bucket.trim().length > 0 &&
    accessKeyId.trim().length > 0 &&
    secretAccessKey.length > 0 &&
    !testing;

  const runConnect = async () => {
    setError('');
    setTesting(true);
    const candidate: S3Config = {
      endpoint: endpoint.trim(),
      region: region.trim() || DEFAULT_S3_REGION,
      bucket: bucket.trim(),
      prefix: prefix.trim(),
      accessKeyId: accessKeyId.trim(),
      secretAccessKey,
      forcePathStyle,
    };
    try {
      await testConnection(candidate);
      await onSaved(candidate);
    } catch (err) {
      setError(
        getString('backupScreen.s3.connectionFailed', {
          error: getErrorMessage(err),
        }),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = () => {
    if (/^http:\/\//i.test(endpoint.trim())) {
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
          <View style={styles.formFields}>
            <TextInput
              value={endpoint}
              label={getString('backupScreen.s3.endpoint')}
              placeholder="https://s3.us-east-1.amazonaws.com"
              onChangeText={setEndpoint}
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
              value={region}
              label={getString('backupScreen.s3.region')}
              placeholder={DEFAULT_S3_REGION}
              onChangeText={setRegion}
              autoCapitalize="none"
              autoCorrect={false}
              mode="outlined"
              underlineColor={theme.outline}
              theme={{ colors: { ...theme } }}
              placeholderTextColor={theme.onSurfaceDisabled}
              disabled={testing}
            />
            <TextInput
              value={bucket}
              label={getString('backupScreen.s3.bucket')}
              onChangeText={setBucket}
              autoCapitalize="none"
              autoCorrect={false}
              mode="outlined"
              underlineColor={theme.outline}
              theme={{ colors: { ...theme } }}
              placeholderTextColor={theme.onSurfaceDisabled}
              disabled={testing}
            />
            <TextInput
              value={prefix}
              label={getString('backupScreen.s3.prefix')}
              placeholder={DEFAULT_S3_PREFIX}
              onChangeText={setPrefix}
              autoCapitalize="none"
              autoCorrect={false}
              mode="outlined"
              underlineColor={theme.outline}
              theme={{ colors: { ...theme } }}
              placeholderTextColor={theme.onSurfaceDisabled}
              disabled={testing}
            />
            <TextInput
              value={accessKeyId}
              label={getString('backupScreen.s3.accessKeyId')}
              onChangeText={setAccessKeyId}
              autoCapitalize="none"
              autoCorrect={false}
              mode="outlined"
              underlineColor={theme.outline}
              theme={{ colors: { ...theme } }}
              placeholderTextColor={theme.onSurfaceDisabled}
              disabled={testing}
            />
            <TextInput
              value={secretAccessKey}
              label={getString('backupScreen.s3.secretAccessKey')}
              onChangeText={setSecretAccessKey}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={!showSecret}
              mode="outlined"
              underlineColor={theme.outline}
              theme={{ colors: { ...theme } }}
              placeholderTextColor={theme.onSurfaceDisabled}
              disabled={testing}
              right={
                <TextInput.Icon
                  icon={showSecret ? 'eye-off' : 'eye'}
                  color={theme.onSurfaceVariant}
                  onPress={() => setShowSecret(prev => !prev)}
                />
              }
            />
          </View>
          <SwitchItem
            label={getString('backupScreen.s3.forcePathStyle')}
            description={getString('backupScreen.s3.forcePathStyleDescription')}
            value={forcePathStyle}
            theme={theme}
            onPress={() => {
              if (!testing) {
                setForcePathStyle(prev => !prev);
              }
            }}
          />
          {error ? (
            <Text style={[styles.error, { color: theme.error }]}>{error}</Text>
          ) : null}
        </ScrollView>
      </Dialog.ScrollArea>
      <View style={styles.footerContainer}>
        <Button
          disabled={!canConnect}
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

const formatBucketSubtitle = (config?: S3StoredConfig): string | undefined => {
  if (!config?.bucket) {
    return undefined;
  }
  return config.prefix ? `${config.bucket} · ${config.prefix}` : config.bucket;
};

export default function S3Modal({ visible, theme, closeModal }: S3ModalProps) {
  const { config, isConfigured, loadSecretAccessKey, saveConfig, clearConfig } =
    useS3Backup();
  const [step, setStep] = useState<S3Step>(() =>
    isConfigured ? S3Step.CONNECTED : S3Step.CONFIGURE,
  );

  useEffect(() => {
    if (!visible) {
      return;
    }
    if (!isConfigured) {
      // oxlint-disable-next-line react/set-state-in-effect
      setStep(S3Step.CONFIGURE);
      return;
    }
    setStep(S3Step.CONNECTED);
    let active = true;
    loadSecretAccessKey()
      .then(secret => {
        if (active && !secret) {
          setStep(S3Step.CONFIGURE);
        }
      })
      .catch(() => {
        if (active) {
          setStep(S3Step.CONFIGURE);
        }
      });
    return () => {
      active = false;
    };
  }, [visible, isConfigured, loadSecretAccessKey]);

  const handleSaved = useCallback(
    async (nextConfig: S3Config) => {
      await saveConfig(nextConfig);
      setStep(S3Step.CONNECTED);
    },
    [saveConfig],
  );

  const handleDisconnect = useCallback(async () => {
    await clearConfig();
    setStep(S3Step.CONFIGURE);
  }, [clearConfig]);

  const configVersion = config?.configVersion;

  const handleCreateBackup = useCallback(
    (backupName: string, options: BackupOptions) => {
      if (configVersion === undefined) {
        return;
      }
      closeModal();
      backgroundTasks.enqueue({
        name: 'S3_BACKUP',
        data: { backupName, options, configVersion },
      });
    },
    [closeModal, configVersion],
  );

  const handleLoadBackups = useCallback(async (): Promise<
    RemoteBackupListItem[]
  > => {
    const fullConfig = await getS3Config();
    if (!fullConfig) {
      throw new Error(getString('backupScreen.s3.notConfigured'));
    }
    const items = await listBackups(fullConfig);
    return items.map(item => ({
      id: item.key,
      name: item.name,
      lastModified: item.lastModified,
      size: item.size,
    }));
  }, []);

  const handleDeleteBackup = useCallback(async (item: RemoteBackupListItem) => {
    const fullConfig = await getS3Config();
    if (!fullConfig) {
      throw new Error(getString('backupScreen.s3.notConfigured'));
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
        name: 'S3_RESTORE',
        data: { objectKey: item.id, configVersion },
      });
    },
    [closeModal, configVersion],
  );

  const subtitle =
    step !== S3Step.CONFIGURE ? formatBucketSubtitle(config) : undefined;

  const renderStep = () => {
    switch (step) {
      case S3Step.CONFIGURE:
        return (
          <ConfigureS3
            initialConfig={config}
            loadSecretAccessKey={loadSecretAccessKey}
            theme={theme}
            canCancelToConnected={isConfigured}
            onSaved={handleSaved}
            onCancel={() => setStep(S3Step.CONNECTED)}
          />
        );
      case S3Step.CONNECTED:
        return (
          <RemoteConnectedStep
            theme={theme}
            onBackup={() => setStep(S3Step.CREATE_BACKUP)}
            onRestore={() => setStep(S3Step.RESTORE_BACKUP)}
            onEditConfig={() => setStep(S3Step.CONFIGURE)}
            onDisconnect={handleDisconnect}
          />
        );
      case S3Step.CREATE_BACKUP:
        return (
          <RemoteCreateBackupStep
            theme={theme}
            onCancel={() => setStep(S3Step.CONNECTED)}
            onConfirm={handleCreateBackup}
          />
        );
      case S3Step.RESTORE_BACKUP:
        return (
          <RemoteRestoreBackupStep
            theme={theme}
            loadBackups={handleLoadBackups}
            loadErrorKey="backupScreen.s3.loadBackupsFailed"
            deleteErrorKey="backupScreen.s3.deleteFailed"
            onDelete={handleDeleteBackup}
            onRestore={handleRestore}
            onCancel={() => setStep(S3Step.CONNECTED)}
          />
        );
    }
  };

  return (
    <Dialog.Root visible={visible} onDismiss={closeModal}>
      <Dialog.Header>
        <Dialog.Title>{getString('backupScreen.s3.backupTitle')}</Dialog.Title>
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
    paddingHorizontal: 16,
  },
  footerContainer: {
    flexDirection: 'row-reverse',
    marginTop: 16,
  },
  formFields: {
    gap: 10,
    paddingBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  formScroll: {
    paddingBottom: 8,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 4,
  },
});
