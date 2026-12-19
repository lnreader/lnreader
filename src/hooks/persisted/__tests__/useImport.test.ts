import { act, renderHook } from '@testing-library/react-native';
import { backgroundTasks } from '@services/backgroundTasks';
import useImport from '../useImport';

jest.mock('@services/backgroundTasks', () => ({
  backgroundTasks: { enqueue: jest.fn() },
}));

it('queues all selected EPUBs and ignores a canceled picker', () => {
  const { result } = renderHook(useImport);
  act(() => result.current.importNovel({ canceled: true, assets: null }));
  expect(backgroundTasks.enqueue).not.toHaveBeenCalled();

  act(() =>
    result.current.importNovel({
      canceled: false,
      assets: [
        { uri: 'file:///one.epub', name: 'one.epub', lastModified: 0 },
        { uri: 'file:///two.epub', name: 'two.epub', lastModified: 0 },
      ],
    }),
  );
  expect(backgroundTasks.enqueue).toHaveBeenCalledWith({
    name: 'IMPORT_EPUB',
    data: {
      files: [
        { filename: 'one.epub', uri: 'file:///one.epub' },
        { filename: 'two.epub', uri: 'file:///two.epub' },
      ],
    },
  });
});
