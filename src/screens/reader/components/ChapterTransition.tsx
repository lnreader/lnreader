import { Text } from 'react-native';
import { List, RadioButton } from '@components';
import { useChapterGeneralSettings, useTheme } from '@hooks/persisted';
import { getString } from '@i18n/translations';

export function ChapterTransition() {
  const theme = useTheme();
  const { infiniteScroll, swipeChapterAtEdge, setChapterGeneralSettings } =
    useChapterGeneralSettings();
  const mode = infiniteScroll
    ? 'infiniteScroll'
    : swipeChapterAtEdge
      ? 'chapterSwipe'
      : 'chapterButton';
  return (
    <>
      <List.SubHeader theme={theme}>
        {getString('readerScreen.bottomSheet.chapterTransition')}
      </List.SubHeader>
      {(['chapterButton', 'chapterSwipe', 'infiniteScroll'] as const).map(
        option => (
          <RadioButton
            key={option}
            theme={theme}
            status={option === mode}
            label={getString(`readerScreen.bottomSheet.${option}`)}
            onPress={() =>
              setChapterGeneralSettings({
                infiniteScroll: option === 'infiniteScroll',
                swipeChapterAtEdge: option === 'chapterSwipe',
              })
            }
          />
        ),
      )}
      {mode !== 'chapterButton' && (
        <Text
          style={{
            color: theme.onSurfaceVariant,
            paddingHorizontal: 16,
            paddingBottom: 8,
          }}
        >
          {getString(`readerScreen.bottomSheet.${mode}Description`)}
        </Text>
      )}
    </>
  );
}
