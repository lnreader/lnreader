import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Dialog } from '@components/Dialog';
import Slider from '@components/Slider/Slider';
import SwitchItem from '@components/Switch/SwitchItem';
import {
  TTS_CONTROLLER_FADE_DELAY,
  TTS_CONTROLLER_FADE_OPACITY,
  useChapterReaderSettings,
  type ChapterReaderSettings,
} from '@hooks/persisted/useSettings';
import { useTheme } from '@hooks/persisted/useTheme';
import { getString } from '@i18n/translations';

const DEFAULT_FADE_DELAY_SEC = 3;
const DEFAULT_FADE_OPACITY = 0.3;

const toPercent = (fraction: number) => Math.round(fraction * 100);

/** One-line description of the floating button settings, for the TTS tab. */
export const getTtsControllerSummary = (
  tts: ChapterReaderSettings['tts'],
): string => {
  const remember = tts?.rememberControllerPosition === true;
  const fade = tts?.controllerAutoFade === true;
  if (!remember && !fade) {
    return getString('readerScreen.ttsController.summaryOff');
  }
  const rememberText = getString('readerScreen.ttsController.summaryRemember');
  if (!fade) {
    return rememberText;
  }
  const fadeText = getString('readerScreen.ttsController.summaryFade', {
    percent: toPercent(tts?.controllerFadeOpacity ?? DEFAULT_FADE_OPACITY),
    seconds: tts?.controllerFadeDelaySec ?? DEFAULT_FADE_DELAY_SEC,
  });
  return remember
    ? getString('readerScreen.ttsController.summaryBoth', {
        remember: rememberText,
        fade: fadeText,
      })
    : fadeText;
};

type Props = {
  visible: boolean;
  onDismiss(): void;
};

const TtsControllerSettingsDialog = ({ visible, onDismiss }: Props) => {
  const theme = useTheme();
  const { tts, setChapterReaderSettings } = useChapterReaderSettings();
  // Shown while sliding; settings are written only on release, because each
  // write re-sends the reader settings to the page.
  const [dragDelay, setDragDelay] = useState<number>();
  const [dragOpacity, setDragOpacity] = useState<number>();

  const autoFade = tts?.controllerAutoFade === true;
  const delay = tts?.controllerFadeDelaySec ?? DEFAULT_FADE_DELAY_SEC;
  const opacity = tts?.controllerFadeOpacity ?? DEFAULT_FADE_OPACITY;

  const update = (values: Partial<NonNullable<ChapterReaderSettings['tts']>>) =>
    setChapterReaderSettings({ tts: { ...tts, ...values } });

  return (
    <Dialog.Root visible={visible} onDismiss={onDismiss}>
      <Dialog.Header>
        <Dialog.Title>
          {getString('readerScreen.ttsController.dialogTitle')}
        </Dialog.Title>
      </Dialog.Header>
      <Dialog.Content>
        <SwitchItem
          label={getString('readerScreen.ttsController.rememberPosition')}
          description={getString(
            'readerScreen.ttsController.rememberPositionDesc',
          )}
          value={tts?.rememberControllerPosition === true}
          onPress={() =>
            update({
              rememberControllerPosition: !(
                tts?.rememberControllerPosition === true
              ),
            })
          }
          theme={theme}
        />
        <SwitchItem
          label={getString('readerScreen.ttsController.autoFade')}
          description={getString('readerScreen.ttsController.autoFadeDesc')}
          value={autoFade}
          onPress={() => update({ controllerAutoFade: !autoFade })}
          theme={theme}
        />
        <View style={styles.sliderSection}>
          <Text style={[styles.sliderLabel, { color: theme.onSurface }]}>
            {getString('readerScreen.ttsController.fadeDelay', {
              seconds: dragDelay ?? delay,
            })}
          </Text>
          <Slider
            testID="fade-delay-slider"
            value={delay}
            min={TTS_CONTROLLER_FADE_DELAY.min}
            max={TTS_CONTROLLER_FADE_DELAY.max}
            step={TTS_CONTROLLER_FADE_DELAY.step}
            disabled={!autoFade}
            accessibilityLabel={getString(
              'readerScreen.ttsController.fadeDelay',
              { seconds: dragDelay ?? delay },
            )}
            onValueChange={setDragDelay}
            onSlidingComplete={value => {
              setDragDelay(undefined);
              update({ controllerFadeDelaySec: value });
            }}
          />
        </View>
        <View style={styles.sliderSection}>
          <Text style={[styles.sliderLabel, { color: theme.onSurface }]}>
            {getString('readerScreen.ttsController.fadeOpacity', {
              percent: toPercent(dragOpacity ?? opacity),
            })}
          </Text>
          <Slider
            testID="fade-opacity-slider"
            value={opacity}
            min={TTS_CONTROLLER_FADE_OPACITY.min}
            max={TTS_CONTROLLER_FADE_OPACITY.max}
            step={TTS_CONTROLLER_FADE_OPACITY.step}
            disabled={!autoFade}
            accessibilityLabel={getString(
              'readerScreen.ttsController.fadeOpacity',
              { percent: toPercent(dragOpacity ?? opacity) },
            )}
            onValueChange={setDragOpacity}
            onSlidingComplete={value => {
              setDragOpacity(undefined);
              update({ controllerFadeOpacity: value });
            }}
          />
        </View>
      </Dialog.Content>
      <Dialog.Actions>
        <Dialog.Action onPress={onDismiss}>
          {getString('common.close')}
        </Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

const styles = StyleSheet.create({
  sliderSection: { marginTop: 12 },
  sliderLabel: { fontSize: 14, marginBottom: 4 },
});

export default TtsControllerSettingsDialog;
