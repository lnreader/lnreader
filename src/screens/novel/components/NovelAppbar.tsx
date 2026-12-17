import React, { memo, useCallback, useMemo, useState } from 'react';
import { getString } from '@i18n/translations';
import { Appbar } from 'react-native-paper';
import { Menu as DefaultMenu } from '@components';
import { ThemeColors } from '@theme/types';
import Animated, {
  SharedValue,
  SlideOutUp,
  interpolateColor,
  useAnimatedStyle,
} from 'react-native-reanimated';
import ExportNovelAsEpubButton from './ExportNovelAsEpubButton';
import { NovelInfo } from '@database/types';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { MaterialDesignIconName } from '@type/icon';
import { useTranslateSettings } from '@hooks/persisted';
import {
  LanguagePickerModal,
  LANGUAGES,
} from '@screens/reader/components/ReaderBottomSheet/TranslateTab';
import { NOVEL_APPBAR_HEIGHT } from '../novelLayout';

const NovelAppbarAction = memo(
  ({
    icon,
    onPress,
    theme,
    style,
    size = 24,
  }: {
    icon: MaterialDesignIconName;
    onPress: () => void;
    theme: ThemeColors;
    style?: StyleProp<ViewStyle>;
    size?: number;
  }) => {
    const appbarTheme = useMemo(() => ({ colors: theme }), [theme]);
    return (
      <Appbar.Action
        theme={appbarTheme}
        icon={icon}
        onPress={onPress}
        style={style}
        size={size}
      />
    );
  },
);

const Menu = React.memo(
  ({
    visible,
    onDismiss,
    anchor,
    items,
    theme,
  }: {
    visible: boolean;
    onDismiss: () => void;
    anchor: React.ReactNode;
    theme: ThemeColors;
    items: { label: string; onPress: () => void }[];
  }) => {
    const contentStyle = useMemo(
      () => ({ backgroundColor: theme.surface2 }),
      [theme.surface2],
    );
    const itemStyle = useMemo(
      () => ({ backgroundColor: theme.surface2 }),
      [theme.surface2],
    );
    const titleStyle = useMemo(
      () => ({ color: theme.onSurface }),
      [theme.onSurface],
    );

    return (
      <DefaultMenu
        visible={visible}
        onDismiss={onDismiss}
        anchor={anchor}
        contentStyle={contentStyle}
      >
        {items.map((item, index) => (
          <DefaultMenu.Item
            key={index + item.label}
            title={item.label}
            style={itemStyle}
            titleStyle={titleStyle}
            onPress={() => {
              onDismiss();
              item.onPress();
            }}
          />
        ))}
      </DefaultMenu>
    );
  },
);

const NovelAppbar = ({
  novel,
  theme,
  isLocal,
  downloadChapters,
  deleteChapters,
  showEditInfoModal,
  downloadCustomChapterModal,
  setCustomNovelCover,
  goBack,
  shareNovel,
  refreshNovel,
  editCategories,
  showJumpToChapterModal,
  headerOpacity,
  hideActions = false,
  translateChapters,
  clearNovelTranslations,
}: {
  novel: NovelInfo | undefined;
  theme: ThemeColors;
  isLocal: boolean | undefined;
  downloadChapters: (amount: number | 'all' | 'unread') => void;
  deleteChapters: () => void;
  showEditInfoModal: React.Dispatch<React.SetStateAction<boolean>>;
  downloadCustomChapterModal: () => void;
  setCustomNovelCover: () => Promise<void>;
  goBack: () => void;
  shareNovel: () => void;
  refreshNovel: () => void;
  editCategories: () => void;
  showJumpToChapterModal: (arg: boolean) => void;
  headerOpacity: SharedValue<number>;
  hideActions?: boolean;
  translateChapters: (amount: 'all' | 'unread') => void;
  clearNovelTranslations: () => void;
}) => {
  const { translateEnabled, translateTargetLanguage, setTranslateSettings } =
    useTranslateSettings();
  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const headerOpacityStyle = useAnimatedStyle(() => {
    const backgroundColor = interpolateColor(
      headerOpacity.value,
      [0, 1],
      ['transparent', theme.surface2 || theme.surface],
    );
    return {
      backgroundColor,
    };
  });

  const [downloadMenu, showDownloadMenu] = useState(false);
  const [extraMenu, showExtraMenu] = useState(false);

  const appbarTheme = useMemo(() => ({ colors: theme }), [theme]);

  const renderExportIcon = useCallback(
    (onPress: () => void) => (
      <NovelAppbarAction
        theme={theme}
        icon="file-export-outline"
        onPress={onPress}
      />
    ),
    [theme],
  );

  const downloadMenuItems = useMemo(() => {
    return [
      {
        label: getString('novelScreen.download.next'),
        onPress: () => downloadChapters(1),
      },
      {
        label: getString('novelScreen.download.next5'),
        onPress: () => downloadChapters(5),
      },
      {
        label: getString('novelScreen.download.next10'),
        onPress: () => downloadChapters(10),
      },
      {
        label: getString('novelScreen.download.custom'),
        onPress: () => downloadCustomChapterModal(),
      },
      {
        label: getString('novelScreen.download.unread'),
        onPress: () => downloadChapters('unread'),
      },
      {
        label: getString('common.all'),
        onPress: () => downloadChapters('all'),
      },
      {
        label: getString('novelScreen.download.delete'),
        onPress: () => deleteChapters(),
      },
    ];
  }, [deleteChapters, downloadChapters, downloadCustomChapterModal]);

  const extraMenuItems = useMemo(() => {
    const items = [];

    if (!isLocal) {
      items.push({
        label: getString('webview.refresh'),
        onPress: refreshNovel,
      });
    }

    if (novel?.inLibrary) {
      items.push({
        label: getString('categories.header'),
        onPress: editCategories,
      });
    }

    items.push(
      {
        label: getString('webview.share'),
        onPress: shareNovel,
      },
      {
        label: getString('novelScreen.edit.info'),
        onPress: () => showEditInfoModal(true),
      },
      {
        label: getString('novelScreen.edit.cover'),
        onPress: () => setCustomNovelCover(),
      },
    );

    if (translateEnabled) {
      items.push(
        {
          label: getString('novelScreen.translateAll'),
          onPress: () => translateChapters('all'),
        },
        {
          label: getString('novelScreen.translateUnread'),
          onPress: () => translateChapters('unread'),
        },
        {
          label: getString('novelScreen.removeTranslations'),
          onPress: clearNovelTranslations,
        },
        {
          label: getString('translation.translateTo', {
            language:
              LANGUAGES.find(l => l.code === translateTargetLanguage)?.label ||
              translateTargetLanguage.toUpperCase(),
          }),
          onPress: () => setLanguageModalVisible(true),
        },
        {
          label: getString('translation.disableTranslation'),
          onPress: () => setTranslateSettings({ translateEnabled: false }),
        },
      );
    } else {
      items.push({
        label: getString('translation.enableTranslation'),
        onPress: () => setTranslateSettings({ translateEnabled: true }),
      });
    }

    return items;
  }, [
    editCategories,
    isLocal,
    novel?.inLibrary,
    refreshNovel,
    setCustomNovelCover,
    shareNovel,
    showEditInfoModal,
    translateEnabled,
    translateTargetLanguage,
    setTranslateSettings,
    translateChapters,
    clearNovelTranslations,
  ]);

  const openDlMenu = useCallback(() => showDownloadMenu(true), []);
  const closeDlMenu = useCallback(() => showDownloadMenu(false), []);
  const openExtraMenu = useCallback(() => showExtraMenu(true), []);
  const closeExtraMenu = useCallback(() => showExtraMenu(false), []);

  const openJumpToChapter = useCallback(
    () => showJumpToChapterModal(true),
    [showJumpToChapterModal],
  );

  const headerTheme = useMemo(
    () => ({ colors: { ...theme, surface: 'transparent' } }),
    [theme],
  );

  return (
    <>
      <Animated.View
        exiting={SlideOutUp.duration(250)}
        style={headerOpacityStyle}
      >
        <Appbar.Header style={styles.header} theme={headerTheme}>
          <Appbar.BackAction onPress={goBack} />

          {hideActions ? null : (
            <View style={styles.row}>
              <ExportNovelAsEpubButton
                novel={novel}
                renderIcon={renderExportIcon}
              />
              <NovelAppbarAction
                theme={theme}
                icon="book-search-outline"
                onPress={openJumpToChapter}
              />
              {!isLocal ? (
                <Menu
                  theme={theme}
                  visible={downloadMenu}
                  onDismiss={closeDlMenu}
                  anchor={
                    <Appbar.Action
                      theme={appbarTheme}
                      icon="download-outline"
                      onPress={openDlMenu}
                      size={26}
                    />
                  }
                  items={downloadMenuItems}
                />
              ) : null}
              <Menu
                visible={extraMenu}
                onDismiss={closeExtraMenu}
                anchor={
                  <Appbar.Action
                    theme={appbarTheme}
                    icon="dots-vertical"
                    onPress={openExtraMenu}
                    size={24}
                  />
                }
                theme={theme}
                items={extraMenuItems}
              />
            </View>
          )}
        </Appbar.Header>
      </Animated.View>
      <LanguagePickerModal
        visible={languageModalVisible}
        onDismiss={() => setLanguageModalVisible(false)}
        currentLanguage={translateTargetLanguage}
        onSelect={code =>
          setTranslateSettings({ translateTargetLanguage: code })
        }
      />
    </>
  );
};

const styles = StyleSheet.create({
  header: {
    height: NOVEL_APPBAR_HEIGHT,
  },
  row: {
    flexDirection: 'row',
    position: 'absolute',
    end: 0,
  },
});

export default memo(NovelAppbar);
