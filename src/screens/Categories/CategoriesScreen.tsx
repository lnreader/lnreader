import { StyleSheet } from 'react-native';
import { startTransition, useOptimistic } from 'react';
import { FAB } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import DraggableFlatList, {
  RenderItemParams,
} from 'react-native-draggable-flatlist';

import { Appbar, EmptyView, SafeAreaView } from '@components/index';
import AddCategoryModal from './components/AddCategoryModal';

import { updateCategoryOrderInDb } from '@database/queries/CategoryQueries';
import { useBoolean } from '@hooks';
import { getErrorMessage } from '@utils/error';
import { showToast } from '@utils/showToast';
import { useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';

import CategoryCard from './components/CategoryCard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLibraryContext } from '@components/Context/LibraryContext';
import { ExtendedCategory } from '@screens/library/hooks/useLibrary';

const CategoriesScreen = () => {
  const { categories, refreshCategories } = useLibraryContext();
  const [userCategories, setOptimisticCategories] = useOptimistic(categories);
  const theme = useTheme();
  const { goBack } = useNavigation();

  const { bottom, right } = useSafeAreaInsets();

  const {
    value: categoryModalVisible,
    setTrue: showCategoryModal,
    setFalse: closeCategoryModal,
  } = useBoolean();

  const onDragEnd = ({ data }: { data: ExtendedCategory[] }) => {
    startTransition(async () => {
      setOptimisticCategories(data);
      try {
        await updateCategoryOrderInDb(data);
      } catch (error) {
        showToast(getErrorMessage(error));
      }
    });
  };

  const renderItem = ({
    item,
    drag,
    isActive,
  }: RenderItemParams<ExtendedCategory>) => (
    <CategoryCard
      category={item}
      getCategories={refreshCategories}
      drag={drag}
      isActive={isActive}
    />
  );

  return (
    <SafeAreaView excludeTop>
      <Appbar
        title={getString('categories.header')}
        handleGoBack={goBack}
        theme={theme}
      />
      <DraggableFlatList
        data={userCategories}
        contentContainerStyle={styles.contentCtn}
        renderItem={renderItem}
        keyExtractor={item => item.id.toString()}
        onDragEnd={onDragEnd}
        activationDistance={10}
        autoscrollSpeed={100}
        ListEmptyComponent={
          <EmptyView
            icon="Σ(ಠ_ಠ)"
            description={getString('categories.emptyMsg')}
            theme={theme}
          />
        }
      />
      <FAB
        style={[styles.fab, { backgroundColor: theme.primary, right, bottom }]}
        color={theme.onPrimary}
        label={getString('common.add')}
        uppercase={false}
        onPress={showCategoryModal}
        icon={'plus'}
      />

      <AddCategoryModal
        visible={categoryModalVisible}
        closeModal={closeCategoryModal}
        onSuccess={refreshCategories}
      />
    </SafeAreaView>
  );
};

export default CategoriesScreen;

const styles = StyleSheet.create({
  contentCtn: {
    flexGrow: 1,
    paddingBottom: 270,
    paddingVertical: 16,
  },
  fab: {
    bottom: 16,
    margin: 16,
    position: 'absolute',
    right: 0,
  },
});
