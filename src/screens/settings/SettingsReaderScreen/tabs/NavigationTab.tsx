import { Ref, useState } from 'react';
import {
  ScrollView,
  View,
  StyleSheet,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { TextInput } from 'react-native-paper';
import defaultTo from 'lodash-es/defaultTo';
import { useTheme, useChapterGeneralSettings } from '@hooks/persisted';
import { getString } from '@i18n/translations';
import { List, Button } from '@components/index';
import SettingSwitch from '../../components/SettingSwitch';

interface NavigationTabProps {
  scrollRef?: Ref<ScrollViewInstance>;
}

const NavigationTab = ({ scrollRef }: NavigationTabProps) => {
  const theme = useTheme();
  const {
    useVolumeButtons = false,
    volumeButtonsOffset = null,
    verticalSeekbar = true,
    swipeGestures = false,
    pageReader = false,
    invertVolumeButtons = false,
    pageReaderDisableAnimation = false,
    infiniteScroll = false,
    autoScroll = false,
    autoScrollInterval = 10,
    autoScrollOffset = null,
    tapToScroll = false,
    setChapterGeneralSettings,
  } = useChapterGeneralSettings();

  const { height: screenHeight } = useWindowDimensions();

  // the inputs below are uncontrolled (defaultValue); a new key remounts them
  // so they show the reset values
  const [autoScrollInputsKey, setAutoScrollInputsKey] = useState(0);

  const areAutoScrollSettingsDefault =
    autoScrollInterval === 10 && autoScrollOffset === null;

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.contentContainer}
    >
      <View style={styles.section}>
        <List.SubHeader theme={theme}>Navigation Controls</List.SubHeader>
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.volumeButtonsScroll')}
          description={getString(
            'readerScreen.bottomSheet.volumeButtonsScrollDescription',
          )}
          value={useVolumeButtons}
          onPress={() =>
            setChapterGeneralSettings({ useVolumeButtons: !useVolumeButtons })
          }
          theme={theme}
        />
        {useVolumeButtons && (
          <>
            <SettingSwitch
              label={getString('readerScreen.bottomSheet.invertVolumeButtons')}
              description={getString(
                'readerScreen.bottomSheet.invertVolumeButtonsDescription',
              )}
              value={invertVolumeButtons}
              onPress={() =>
                setChapterGeneralSettings({
                  invertVolumeButtons: !invertVolumeButtons,
                })
              }
              theme={theme}
            />
            <View style={styles.inputContainer}>
              <TextInput
                label={getString('readerSettings.volumeButtonOffset')}
                mode="outlined"
                keyboardType="numeric"
                defaultValue={defaultTo(
                  volumeButtonsOffset
                    ? Math.round(volumeButtonsOffset / screenHeight)
                    : null,
                  0.75,
                ).toString()}
                onChangeText={text => {
                  if (!isNaN(Number(text))) {
                    setChapterGeneralSettings({
                      volumeButtonsOffset: Math.round(
                        Number(text) * screenHeight,
                      ),
                    });
                  }
                }}
                style={styles.textInput}
                theme={{ colors: { ...theme } }}
              />
            </View>
          </>
        )}
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.verticalSeekbar')}
          description={getString(
            'readerScreen.bottomSheet.verticalSeekbarDescription',
          )}
          value={verticalSeekbar}
          onPress={() =>
            setChapterGeneralSettings({ verticalSeekbar: !verticalSeekbar })
          }
          theme={theme}
        />
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.swipeGestures')}
          description={getString(
            'readerScreen.bottomSheet.swipeGesturesDescription',
          )}
          value={swipeGestures}
          onPress={() =>
            setChapterGeneralSettings({ swipeGestures: !swipeGestures })
          }
          theme={theme}
        />
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.tapToScroll')}
          description={getString(
            'readerScreen.bottomSheet.tapToScrollDescription',
          )}
          value={tapToScroll}
          onPress={() =>
            setChapterGeneralSettings({ tapToScroll: !tapToScroll })
          }
          theme={theme}
        />
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.disableReaderAnimations')}
          description={getString(
            'readerScreen.bottomSheet.disableReaderAnimationsDescription',
          )}
          value={pageReaderDisableAnimation}
          onPress={() =>
            setChapterGeneralSettings({
              pageReaderDisableAnimation: !pageReaderDisableAnimation,
            })
          }
          theme={theme}
        />
      </View>

      <View style={styles.section}>
        <List.SubHeader theme={theme}>Reading Mode</List.SubHeader>
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.pageReader')}
          description={getString(
            'readerScreen.bottomSheet.pageReaderDescription',
          )}
          value={pageReader}
          onPress={() => setChapterGeneralSettings({ pageReader: !pageReader })}
          theme={theme}
        />
        {!pageReader && (
          <SettingSwitch
            label={getString('readerScreen.bottomSheet.infiniteScroll')}
            description={getString(
              'readerScreen.bottomSheet.infiniteScrollDescription',
            )}
            value={infiniteScroll}
            onPress={() =>
              setChapterGeneralSettings({ infiniteScroll: !infiniteScroll })
            }
            theme={theme}
          />
        )}
      </View>

      <View style={styles.section}>
        <List.SubHeader theme={theme}>
          {getString('readerScreen.bottomSheet.autoscroll')}
        </List.SubHeader>
        <SettingSwitch
          label={getString('readerScreen.bottomSheet.autoscroll')}
          description={getString(
            'readerScreen.bottomSheet.autoscrollDescription',
          )}
          value={autoScroll}
          onPress={() => setChapterGeneralSettings({ autoScroll: !autoScroll })}
          theme={theme}
        />
        {autoScroll && (
          <>
            <View style={styles.inputContainer}>
              <TextInput
                key={`autoScrollInterval-${autoScrollInputsKey}`}
                label={getString('readerSettings.autoScrollInterval')}
                mode="outlined"
                keyboardType="numeric"
                defaultValue={defaultTo(autoScrollInterval, 10).toString()}
                onChangeText={text => {
                  if (text) {
                    setChapterGeneralSettings({
                      autoScrollInterval: Number(text),
                    });
                  }
                }}
                style={styles.textInput}
                theme={{ colors: { ...theme } }}
              />
            </View>
            <View style={styles.inputContainer}>
              <TextInput
                key={`autoScrollOffset-${autoScrollInputsKey}`}
                label={getString('readerSettings.autoScrollOffset')}
                mode="outlined"
                keyboardType="numeric"
                defaultValue={defaultTo(
                  autoScrollOffset,
                  Math.round(screenHeight),
                ).toString()}
                onChangeText={text => {
                  if (text) {
                    setChapterGeneralSettings({
                      autoScrollOffset: Number(text),
                    });
                  }
                }}
                style={styles.textInput}
                theme={{ colors: { ...theme } }}
              />
            </View>
            {!areAutoScrollSettingsDefault && (
              <View style={styles.buttonContainer}>
                <Button
                  style={styles.button}
                  title={getString('common.reset')}
                  onPress={() => {
                    // one update: two calls would each spread the same old
                    // settings, and the second would restore the interval
                    setChapterGeneralSettings({
                      autoScrollInterval: 10,
                      autoScrollOffset: null,
                    });
                    setAutoScrollInputsKey(k => k + 1);
                  }}
                />
              </View>
            )}
          </>
        )}
      </View>

      <View style={styles.bottomSpacing} />
    </ScrollView>
  );
};

export default NavigationTab;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: 24,
  },
  section: {
    marginVertical: 8,
  },
  inputContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  textInput: {
    fontSize: 14,
  },
  buttonContainer: {
    marginHorizontal: 16,
    marginVertical: 8,
  },
  button: {
    marginVertical: 8,
  },
  bottomSpacing: {
    height: 24,
  },
});
