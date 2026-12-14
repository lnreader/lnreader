import { StyleSheet, View } from 'react-native';
import type { ThemeColors } from '@theme/types';
import { getLoadingColors } from '@utils/useLoadingColors';

const ROWS = [0, 1, 2, 3, 4, 5];

const DownloadsSkeletonLoading = ({ theme }: { theme: ThemeColors }) => {
  const [, backgroundColor] = getLoadingColors(theme, true);
  const fill = { backgroundColor };

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {ROWS.map(row => (
        <View key={row} style={styles.row}>
          <View style={[styles.cover, fill]} />
          <View style={styles.text}>
            <View style={[styles.title, fill]} />
            <View style={[styles.subtitle, fill]} />
          </View>
        </View>
      ))}
    </View>
  );
};

export default DownloadsSkeletonLoading;

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 16,
    height: 64,
    paddingHorizontal: 16,
  },
  cover: { borderRadius: 4, height: 40, width: 40 },
  text: { flex: 1, gap: 4 },
  title: { borderRadius: 4, height: 16, width: '65%' },
  subtitle: { borderRadius: 4, height: 12, width: '28%' },
});
