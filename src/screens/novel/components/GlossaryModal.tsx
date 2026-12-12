import { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@react-native-vector-icons/material-design-icons';
import { TextInput } from 'react-native-paper';
import * as Clipboard from 'expo-clipboard';
import { getString } from '@i18n/translations';
import { Dialog } from '@components';
import { ThemeColors } from '@theme/types';
import { NovelInfo } from '@database/types';
import { showToast } from '@utils/showToast';
import {
  glossaryKey,
  parseGlossary,
  useGlossary,
} from '@services/glossary/glossary';

interface GlossaryModalProps {
  theme: ThemeColors;
  hideModal: () => void;
  modalVisible: boolean;
  novel: NovelInfo;
  initialTerm?: string;
}

const GlossaryModalContent = ({
  theme,
  hideModal,
  novel,
  initialTerm,
}: Omit<GlossaryModalProps, 'modalVisible'>) => {
  const [glossary, setGlossary] = useGlossary(glossaryKey(novel));
  const selected = initialTerm?.trim() ?? '';
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(() => (initialTerm ? selected : null));
  const [term, setTerm] = useState(selected);
  const [replacement, setReplacement] = useState(() =>
    Object.hasOwn(glossary, selected) ? glossary[selected] : '',
  );
  const editing = draft !== null && Object.hasOwn(glossary, draft);
  const key = term.trim();
  const duplicate = key !== draft && Object.hasOwn(glossary, key);
  const textColor = { color: theme.onSurface };
  const mutedColor = { color: theme.onSurfaceVariant };
  const inputProps = {
    mode: 'outlined' as const,
    dense: true,
    autoCorrect: false,
    autoCapitalize: 'none' as const,
    theme: { colors: { ...theme } },
    style: styles.input,
  };
  const finish = () => (initialTerm ? hideModal() : setDraft(null));
  const open = (original: string) => {
    setDraft(original);
    setTerm(original);
    setReplacement(original ? glossary[original] : '');
  };
  const save = () => {
    if (!key || duplicate) return;
    const updated = { ...glossary, [key]: replacement.trim() };
    if (draft && draft !== key) delete updated[draft];
    setGlossary(updated);
    setQuery('');
    finish();
  };
  const remove = () => {
    if (!draft) return;
    Alert.alert(getString('glossary.removeTerm'), draft, [
      { text: getString('common.cancel'), style: 'cancel' },
      {
        text: getString('common.delete'),
        style: 'destructive',
        onPress: () => {
          const updated = { ...glossary };
          delete updated[draft];
          setGlossary(updated);
          finish();
        },
      },
    ]);
  };
  if (draft !== null) {
    return (
      <Dialog.Root visible onDismiss={finish}>
        <Dialog.Title>
          {getString(editing ? 'glossary.editTerm' : 'glossary.add')}
        </Dialog.Title>
        <Dialog.ScrollArea>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
          >
            <TextInput
              {...inputProps}
              label={getString('glossary.term')}
              value={term}
              onChangeText={setTerm}
              error={duplicate}
              autoFocus={!draft}
            />
            {duplicate && (
              <Text style={[styles.note, { color: theme.error }]}>
                {getString('glossary.duplicate')}
              </Text>
            )}
            <TextInput
              {...inputProps}
              label={getString('glossary.replacement')}
              value={replacement}
              onChangeText={setReplacement}
              onSubmitEditing={save}
              autoFocus={Boolean(draft)}
              selectTextOnFocus
            />
            <Text style={[styles.note, mutedColor]}>
              {getString('glossary.hideHint')}
            </Text>
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions>
          {editing && (
            <Dialog.Action
              tone="danger"
              title={getString('common.delete')}
              onPress={remove}
            />
          )}
          <Dialog.Action title={getString('common.cancel')} onPress={finish} />
          <Dialog.Action
            title={getString('common.save')}
            disabled={!key || duplicate}
            onPress={save}
          />
        </Dialog.Actions>
      </Dialog.Root>
    );
  }
  const entries = Object.entries(glossary);
  const search = query.trim().toLowerCase();
  const filtered = entries
    .filter(pair => pair.some(value => value.toLowerCase().includes(search)))
    .sort(([left], [right]) => left.localeCompare(right));
  const importFromClipboard = async () => {
    const parsed = parseGlossary(await Clipboard.getStringAsync());
    if (!parsed) return showToast(getString('glossary.importFailed'));
    setGlossary({ ...glossary, ...parsed });
    setQuery('');
    showToast(
      getString('glossary.imported', { count: Object.keys(parsed).length }),
    );
  };
  const exportToClipboard = async () => {
    await Clipboard.setStringAsync(JSON.stringify(glossary, null, 2));
    showToast(getString('glossary.exported', { count: entries.length }));
  };
  return (
    <Dialog.Root visible onDismiss={hideModal}>
      <Dialog.Title>
        {getString('glossary.title')} · {entries.length}
      </Dialog.Title>
      <Dialog.ScrollArea>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          <TextInput
            {...inputProps}
            label={getString('glossary.searchTerms')}
            value={query}
            onChangeText={setQuery}
            left={<TextInput.Icon icon="magnify" />}
          />
          <Text style={[styles.note, mutedColor]}>
            {getString('glossary.readerNote')}
          </Text>
          {!filtered.length && (
            <Text style={[styles.note, mutedColor]}>
              {getString(
                entries.length ? 'glossary.noMatches' : 'glossary.empty',
              )}
            </Text>
          )}
          {filtered.map(([original, shown]) => (
            <Pressable
              key={original}
              style={[styles.row, { borderColor: theme.outlineVariant }]}
              accessibilityRole="button"
              accessibilityLabel={`${getString('common.edit')} ${original} → ${shown || getString('glossary.hidden')}`}
              android_ripple={{ color: theme.rippleColor }}
              onPress={() => open(original)}
            >
              <View style={styles.rowText}>
                <Text style={mutedColor}>{original}</Text>
                <Text style={[styles.replacement, textColor]}>
                  → {shown || getString('glossary.hidden')}
                </Text>
              </View>
              <MaterialCommunityIcons
                name="pencil-outline"
                size={20}
                color={theme.primary}
              />
            </Pressable>
          ))}
          <View style={styles.transfer}>
            <Dialog.Action
              title={getString('glossary.import')}
              onPress={importFromClipboard}
            />
            <Dialog.Action
              title={getString('glossary.export')}
              disabled={!entries.length}
              onPress={exportToClipboard}
            />
          </View>
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action
          title={getString('glossary.add')}
          onPress={() => open('')}
        />
        <Dialog.Action title={getString('common.ok')} onPress={hideModal} />
      </Dialog.Actions>
    </Dialog.Root>
  );
};

const GlossaryModal = ({ modalVisible, ...props }: GlossaryModalProps) =>
  modalVisible ? <GlossaryModalContent {...props} /> : null;

export default GlossaryModal;

const styles = StyleSheet.create({
  content: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 8 },
  input: { fontSize: 14, marginBottom: 8 },
  note: { fontSize: 12, marginBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowText: { flex: 1, paddingVertical: 10 },
  replacement: { fontSize: 16, fontWeight: '500', marginTop: 2 },
  transfer: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
});
