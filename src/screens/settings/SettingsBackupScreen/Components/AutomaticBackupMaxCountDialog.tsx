import { FlatList, StyleSheet } from 'react-native';

import { Dialog, RadioButton } from '@components';
import { useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import {
  AUTOMATIC_BACKUP_MAX_COUNTS,
  type AutomaticBackupMaxCount,
} from '@services/backgroundTasks/automaticBackupSchedule';

export const getAutomaticBackupMaxCountLabel = (maxCount: number): string =>
  maxCount === 0
    ? getString('backupScreen.automaticBackupMaxCountUnlimited')
    : getString('backupScreen.automaticBackupMaxCountValue', {
        count: maxCount,
      });

interface AutomaticBackupMaxCountDialogProps {
  maxCount: number;
  visible: boolean;
  onCancel: () => void;
  onSelect: (maxCount: AutomaticBackupMaxCount) => void | Promise<void>;
}

const AutomaticBackupMaxCountDialog = ({
  maxCount,
  visible,
  onCancel,
  onSelect,
}: AutomaticBackupMaxCountDialogProps) => {
  const theme = useTheme();

  return (
    <Dialog.Root visible={visible} onDismiss={onCancel}>
      <Dialog.Title>
        {getString('backupScreen.automaticBackupMaxCount')}
      </Dialog.Title>
      <Dialog.Description>
        {getString('backupScreen.automaticBackupMaxCountDescription')}
      </Dialog.Description>
      <Dialog.ScrollArea>
        <FlatList
          data={AUTOMATIC_BACKUP_MAX_COUNTS}
          keyExtractor={count => count.toString()}
          renderItem={({ item }) => (
            <RadioButton
              label={getAutomaticBackupMaxCountLabel(item)}
              status={item === maxCount}
              onPress={() => onSelect(item)}
              theme={theme}
            />
          )}
          style={styles.scrollArea}
        />
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action onPress={onCancel}>
          {getString('common.cancel')}
        </Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

export default AutomaticBackupMaxCountDialog;

const styles = StyleSheet.create({
  scrollArea: {
    maxHeight: 480,
  },
});
