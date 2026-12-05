import { memo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';

/**
 * One iOS chapter row, matching Android's ChapterRowView
 * 64pt tall with 16pt side padding
 * Bookmark, unread dot with title and subtitle, download button
 * Drawer rows show name and date, current chapter highlighted
 */

export const ROW_HEIGHT = 64;
// 2pt margins, 10pt padding, 20pt title, 2pt gap, 16pt date
export const DRAWER_ROW_HEIGHT = 62;
export const COMPACT_ROW_HEIGHT = 32;

export type RowColors = {
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  primary: string;
  rippleColor: string;
  selectedBackground: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  surfaceVariant: string;
};

export type DownloadState =
  | 'hidden'
  | 'download'
  | 'downloading'
  | 'downloaded'
  | 'expanded'
  | 'collapsed';

export type RowLabels = {
  downloadA11yLabel: string;
  deleteA11yLabel: string;
  downloadingA11yLabel: string;
};

/** Turns processColor output back into a CSS colour */
export const colorFromInt = (value: number) => {
  const argb = value >>> 0;
  const alpha = ((argb >>> 24) & 0xff) / 255;
  return `rgba(${(argb >>> 16) & 0xff}, ${(argb >>> 8) & 0xff}, ${
    argb & 0xff
  }, ${Number(alpha.toFixed(3))})`;
};

interface ChapterRowViewProps {
  variant: 'novel' | 'drawer' | 'grouped';
  title: string;
  subtitle?: string;
  /** Grouped rows show the novel name above the title */
  novelTitle?: string;
  cover?: string;
  unread: boolean;
  bookmarked: boolean;
  selected?: boolean;
  highlighted?: boolean;
  downloadState: DownloadState;
  colors: RowColors;
  labels: RowLabels;
  onPress?: () => void;
  onLongPress?: () => void;
  onCoverPress?: () => void;
  onDownloadPress?: () => void;
}

const DownloadButton = ({
  state,
  colors,
  labels,
  onPress,
}: {
  state: DownloadState;
  colors: RowColors;
  labels: RowLabels;
  onPress?: () => void;
}) => {
  if (state === 'hidden') return null;
  if (state === 'downloading') {
    return (
      <View
        accessible
        accessibilityLabel={labels.downloadingA11yLabel}
        style={styles.downloadButton}
      >
        <ActivityIndicator size="small" color={colors.outline} />
      </View>
    );
  }
  if (state === 'expanded' || state === 'collapsed') {
    return (
      <View style={styles.downloadButton}>
        <MaterialDesignIcons
          name={state === 'expanded' ? 'chevron-up' : 'chevron-down'}
          size={25}
          color={colors.onSurfaceVariant}
        />
      </View>
    );
  }
  const downloaded = state === 'downloaded';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        downloaded ? labels.deleteA11yLabel : labels.downloadA11yLabel
      }
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.downloadButton,
        pressed && { backgroundColor: colors.rippleColor },
      ]}
    >
      <MaterialDesignIcons
        name={downloaded ? 'check-circle' : 'arrow-down-circle-outline'}
        size={25}
        color={downloaded ? colors.onSurface : colors.outline}
      />
    </Pressable>
  );
};

const ChapterRowView = ({
  variant,
  title,
  subtitle,
  novelTitle,
  cover,
  unread,
  bookmarked,
  selected = false,
  highlighted = false,
  downloadState,
  colors,
  labels,
  onPress,
  onLongPress,
  onCoverPress,
  onDownloadPress,
}: ChapterRowViewProps) => {
  const drawer = variant === 'drawer';
  let titleColor: string;
  let subtitleColor: string;
  if (drawer) {
    titleColor = highlighted
      ? colors.onSecondaryContainer
      : unread
        ? colors.onSurface
        : colors.outline;
    subtitleColor = highlighted
      ? colors.onSecondaryContainer
      : unread
        ? colors.onSurfaceVariant
        : colors.outline;
  } else {
    titleColor = !unread
      ? colors.outline
      : bookmarked
        ? colors.primary
        : colors.onSurface;
    subtitleColor = !unread
      ? colors.outline
      : bookmarked
        ? colors.primary
        : colors.onSurfaceVariant;
  }
  const background = highlighted
    ? colors.secondaryContainer
    : selected
      ? colors.selectedBackground
      : undefined;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: selected || highlighted }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={drawer ? styles.drawerRow : styles.row}
    >
      {({ pressed }) => (
        <View
          style={[
            drawer ? styles.drawerContent : styles.content,
            background ? { backgroundColor: background } : null,
            pressed ? { backgroundColor: colors.rippleColor } : null,
          ]}
        >
          {variant === 'grouped' ? (
            <Pressable
              accessibilityRole="imagebutton"
              accessibilityLabel={novelTitle ?? title}
              onPress={onCoverPress}
              style={[styles.cover, { backgroundColor: colors.surfaceVariant }]}
            >
              <MaterialDesignIcons
                name="book-open-page-variant-outline"
                size={20}
                color={colors.onSurfaceVariant}
                style={styles.coverPlaceholder}
              />
              {cover ? (
                <Image
                  source={{ uri: cover }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  recyclingKey={cover}
                />
              ) : null}
            </Pressable>
          ) : null}
          {bookmarked && !drawer ? (
            <MaterialDesignIcons
              name="bookmark"
              size={18}
              color={colors.primary}
              style={styles.bookmark}
            />
          ) : null}
          <View style={styles.text}>
            {novelTitle ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.title,
                  { color: unread ? colors.onSurface : colors.outline },
                ]}
              >
                {novelTitle}
              </Text>
            ) : null}
            <View style={styles.titleLine}>
              {unread &&
              !drawer &&
              downloadState !== 'expanded' &&
              downloadState !== 'collapsed' ? (
                <MaterialDesignIcons
                  name="circle"
                  size={8}
                  color={colors.primary}
                  style={styles.unreadDot}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  drawer ? styles.drawerTitle : styles.title,
                  novelTitle ? styles.groupedChapterTitle : null,
                  { color: titleColor },
                ]}
              >
                {title}
              </Text>
            </View>
            {subtitle ? (
              <Text
                numberOfLines={1}
                style={[
                  drawer ? styles.drawerSubtitle : styles.subtitle,
                  { color: subtitleColor },
                ]}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
          <DownloadButton
            state={downloadState}
            colors={colors}
            labels={labels}
            onPress={onDownloadPress}
          />
        </View>
      )}
    </Pressable>
  );
};

/** Unloaded row, same size and empty */
export const PlaceholderRow = ({ drawer }: { drawer: boolean }) => (
  <View style={drawer ? styles.drawerRow : styles.row} />
);

export default memo(ChapterRowView);

const styles = StyleSheet.create({
  bookmark: {
    marginStart: 2,
    padding: 8,
  },
  content: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    paddingHorizontal: 16,
  },
  cover: {
    alignItems: 'center',
    borderRadius: 4,
    height: 40,
    justifyContent: 'center',
    marginEnd: 16,
    overflow: 'hidden',
    width: 40,
  },
  coverPlaceholder: {
    opacity: 0.45,
  },
  downloadButton: {
    alignItems: 'center',
    borderRadius: 20,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  drawerContent: {
    alignItems: 'center',
    borderRadius: 0,
    flex: 1,
    flexDirection: 'row',
    marginVertical: 2,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  drawerRow: {
    height: DRAWER_ROW_HEIGHT,
  },
  drawerSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  drawerTitle: {
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  groupedChapterTitle: {
    fontSize: 12,
  },
  row: {
    height: ROW_HEIGHT,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 4,
  },
  text: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    flexShrink: 1,
    fontSize: 14,
  },
  titleLine: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  unreadDot: {
    marginEnd: 4,
  },
});
