import React, { useEffect, useState } from 'react';
import { Dimensions, FlatList, StyleSheet, Text, View } from 'react-native';
import { NavigationProp, useNavigation } from '@react-navigation/native';

import { Dialog } from '@components/index';

import { useTheme } from '@hooks/persisted';

import { getString } from '@i18n/translations';
import { getCategoriesWithCount } from '@database/queries/CategoryQueries';
import { updateNovelCategories } from '@database/queries/NovelQueries';
import { CCategory, Category } from '@database/types';
import { Checkbox } from '@components/Checkbox/Checkbox';
import xor from 'lodash-es/xor';
import { RootStackParamList } from '@navigators/types';

interface SetCategoryModalProps {
  novelIds: number[];
  initialCategoryIds?: number[];
  visible: boolean;
  onEditCategories?: () => void;
  closeModal: () => void;
  onSuccess?: () => void | Promise<void>;
  onSubmit?: (categoryIds: number[]) => void | Promise<void>;
  /**
   * Removes the novel from the library. When given, confirming with every
   * category unchecked calls this instead of falling back to the default one.
   */
  onRemove?: () => void | Promise<void>;
}

const SetCategoryModal: React.FC<SetCategoryModalProps> = ({
  novelIds,
  initialCategoryIds,
  closeModal,
  visible,
  onSuccess,
  onEditCategories,
  onSubmit,
  onRemove,
}) => {
  const theme = useTheme();
  const { navigate } = useNavigation<NavigationProp<RootStackParamList>>();
  const [selectedCategories, setSelectedCategories] = useState<Category[]>([]);
  const [categories = [], setCategories] = useState<CCategory[]>();

  useEffect(() => {
    let active = true;
    void getCategoriesWithCount(novelIds).then(result => {
      if (active) {
        setCategories(result);
        setSelectedCategories(
          result.filter(category =>
            initialCategoryIds
              ? initialCategoryIds.includes(category.id)
              : category.novelsCount,
          ),
        );
      }
    });
    return () => {
      active = false;
    };
  }, [initialCategoryIds, novelIds]);

  // Nothing is checked until the categories load, which must not offer removal.
  const removeOnConfirm =
    onRemove && categories.length > 0 && selectedCategories.length === 0
      ? onRemove
      : undefined;

  return (
    <Dialog.Root visible={visible} onDismiss={closeModal}>
      <Dialog.Title>{getString('categories.setCategories')}</Dialog.Title>
      <Dialog.ScrollArea>
        <FlatList
          data={categories}
          style={styles.categoryList}
          renderItem={({ item }) => (
            <Checkbox
              status={
                selectedCategories.find(category => category.id === item.id) !==
                undefined
              }
              label={item.name}
              onPress={() =>
                setSelectedCategories(xor(selectedCategories, [item]))
              }
              theme={theme}
            />
          )}
          ListEmptyComponent={
            <Text
              style={[styles.emptyMessage, { color: theme.onSurfaceVariant }]}
            >
              {getString('categories.setModalEmptyMsg')}
            </Text>
          }
        />
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action
          onPress={() => {
            navigate('MoreStack', {
              screen: 'Categories',
            });
            closeModal();
            onEditCategories?.();
          }}
        >
          {getString('common.edit')}
        </Dialog.Action>
        <View style={styles.flex} />
        <Dialog.Action onPress={closeModal}>
          {getString('common.cancel')}
        </Dialog.Action>
        <Dialog.Action
          tone={removeOnConfirm ? 'danger' : 'primary'}
          onPress={async () => {
            if (removeOnConfirm) {
              closeModal();
              await removeOnConfirm();
              return;
            }
            const categoryIds = selectedCategories.map(category => category.id);
            if (onSubmit) {
              await onSubmit(categoryIds);
            } else {
              await updateNovelCategories(novelIds, categoryIds);
            }
            closeModal();
            void onSuccess?.();
          }}
        >
          {getString(removeOnConfirm ? 'common.remove' : 'common.ok')}
        </Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

export default SetCategoryModal;

const styles = StyleSheet.create({
  categoryList: {
    maxHeight: Dimensions.get('window').height * 0.4,
  },
  emptyMessage: {
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  flex: {
    flex: 1,
  },
});
