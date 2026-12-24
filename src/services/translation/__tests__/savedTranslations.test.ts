import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import { listSavedTranslations } from '../savedTranslations';

const findInSubdirectories = jest.mocked(NativeFile.findInSubdirectories);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('listSavedTranslations', () => {
  it('reports how each chapter was translated, offline first', async () => {
    findInSubdirectories.mockResolvedValueOnce([
      '3/index.en.html',
      '3/index.en.offline.html',
      '12/index.en.html',
      '7/index.en.offline.html',
    ]);

    const saved = await listSavedTranslations('somePlugin', 5, 'en');

    expect(saved).toEqual(
      new Map([
        [3, ['offline', 'online']],
        [12, ['online']],
        [7, ['offline']],
      ]),
    );
  });

  it('asks once for the whole novel, naming only the target language', async () => {
    await listSavedTranslations('somePlugin', 5, 'zh-CN');

    expect(findInSubdirectories).toHaveBeenCalledTimes(1);
    expect(findInSubdirectories).toHaveBeenCalledWith(
      `${NOVEL_STORAGE}/somePlugin/5`,
      ['index.zh-CN.offline.html', 'index.zh-CN.html'],
    );
  });

  it('is empty for a novel with nothing saved', async () => {
    expect(await listSavedTranslations('somePlugin', 5, 'en')).toEqual(
      new Map(),
    );
  });

  it('ignores folders that are not chapters', async () => {
    findInSubdirectories.mockResolvedValueOnce(['covers/index.en.html']);

    expect(await listSavedTranslations('somePlugin', 5, 'en')).toEqual(
      new Map(),
    );
  });

  it('rejects a language code that would escape the chapter folder', async () => {
    await expect(
      listSavedTranslations('somePlugin', 5, '../../etc'),
    ).rejects.toThrow();
    expect(findInSubdirectories).not.toHaveBeenCalled();
  });
});
