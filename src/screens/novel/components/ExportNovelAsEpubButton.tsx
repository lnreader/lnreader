import React, { useMemo } from 'react';
import { Portal } from 'react-native-paper';
import { StatusBar } from 'react-native';

import NativeFile from '@modules/native-file';

import { NovelInfo } from '@database/types';
import { useChapterReaderSettings, useTheme } from '@hooks/persisted';
import { useBoolean } from '@hooks/index';
import { showToast } from '@utils/showToast';
import { getString } from '@i18n/translations';
import { getNovelDownloadedChapters } from '@database/queries/ChapterQueries';
import { backgroundTasks } from '@services/backgroundTasks';
import {
  toEpubExportChapters,
  type SelectedChapter,
} from '@services/epub/selectExportChapters';

import ExportEpubModal, { EpubExportOptions } from './ExportEpubModal';

interface ExportNovelAsEpubButtonProps {
  novel?: NovelInfo;
  renderIcon: (onPress: () => void) => React.ReactNode;
}

const ExportNovelAsEpubButton: React.FC<ExportNovelAsEpubButtonProps> = ({
  novel,
  renderIcon,
}) => {
  const theme = useTheme();

  const {
    value: isModalVisible,
    setTrue: showModal,
    setFalse: hideModal,
  } = useBoolean(false);

  const readerSettings = useChapterReaderSettings();
  const appThemeStylesheet = useMemo(() => {
    if (!novel) {
      return '';
    }

    return `
      html {
        scroll-behavior: smooth;
        overflow-x: hidden;
        padding-top: ${StatusBar.currentHeight ?? 0}px;
        word-wrap: break-word;
      }
      body {
        padding-left: ${readerSettings.padding}%;
        padding-right: ${readerSettings.padding}%;
        padding-bottom: 40px;
        font-size: ${readerSettings.textSize}px;
        color: ${readerSettings.textColor};
        text-align: ${readerSettings.textAlign};
        line-height: ${readerSettings.lineHeight};
        font-family: "${readerSettings.fontFamily}";
        background-color: ${readerSettings.theme};
      }
      hr {
        margin-top: 20px;
        margin-bottom: 20px;
      }
      a {
        color: ${theme.primary};
      }
      img {
        display: block;
        width: auto;
        height: auto;
        max-width: 100%;
      }`;
  }, [novel, readerSettings, theme.primary]);

  const customStylesheet = useMemo(() => {
    if (!novel) {
      return '';
    }

    return readerSettings.customCSS
      .replace(RegExp(`#sourceId-${novel.pluginId}\\s*\\{`, 'g'), 'body {')
      .replace(RegExp(`#sourceId-${novel.pluginId}[^.#A-Z]*`, 'gi'), '');
  }, [novel, readerSettings.customCSS]);

  const epubJavaScript = useMemo(() => {
    if (!novel) {
      return '';
    }

    return `
      let novelName = ${JSON.stringify(novel.name)};
      let chapterName = document.title;
      let sourceId = ${JSON.stringify(novel.pluginId)};
      let chapterId = document.body.dataset.chapterId;
      let novelId = ${JSON.stringify(novel.id)};
      let html = document.body.innerHTML;
      
      ${readerSettings.customJS}
    `;
  }, [novel, readerSettings]);

  const exportNovelAsEpub = async (
    destinationUri: string,
    fileName: string,
    options: EpubExportOptions,
    startChapter?: number,
    endChapter?: number,
  ) => {
    if (!novel) {
      showToast(getString('novelScreen.epub.noNovelSelected'));
      return;
    }

    try {
      const { translation } = options;
      const chapters: SelectedChapter[] = translation
        ? translation.selection.chapters
        : (
            await getNovelDownloadedChapters(novel.id, startChapter, endChapter)
          ).map((chapter, index) => ({ chapter, position: index + 1 }));

      if (chapters.length === 0) {
        showToast(getString('novelScreen.epub.noDownloadedChapters'));
        return;
      }

      let resolvedDestinationUri = destinationUri;
      if (!resolvedDestinationUri) {
        const selectedFolder = await NativeFile.pickDirectory();
        resolvedDestinationUri = selectedFolder.uri;
      }

      const epubChapters = toEpubExportChapters(novel, chapters, {
        includeChapterNumber: options.includeChapterNumber,
        targetLang: translation?.targetLang,
      });

      backgroundTasks.enqueue({
        name: 'EXPORT_EPUB',
        data: {
          novelName: novel.name,
          destinationUri: resolvedDestinationUri,
          fileName,
          chapters: epubChapters,
          metadata: {
            title: novel.name,
            language: translation?.targetLang ?? 'en',
            coverPath: novel.cover || '',
            description: novel.summary || '',
            author: novel.author || '',
            // Reading apps treat two files with one identifier as the same book.
            bookId: `urn:lnreader:${novel.pluginId}:${novel.id}${
              translation ? `:${translation.targetLang}` : ''
            }`,
            stylesheet:
              (options.useAppTheme ? appThemeStylesheet : '') +
              (options.useCustomCSS ? customStylesheet : ''),
            javascript: options.useCustomJS ? epubJavaScript : '',
          },
          ...(translation
            ? { translation: { leftOut: translation.selection.counts.leftOut } }
            : {}),
        },
      });
    } catch (error) {
      showToast(
        getString('novelScreen.epub.exportFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  return (
    <>
      {renderIcon(showModal)}
      <Portal>
        {isModalVisible ? (
          <ExportEpubModal
            isVisible
            novel={novel}
            defaultFileName={novel?.name || 'novel'}
            hideModal={hideModal}
            onSubmit={exportNovelAsEpub}
          />
        ) : null}
      </Portal>
    </>
  );
};

export default ExportNovelAsEpubButton;
