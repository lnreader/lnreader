import { load, type CheerioAPI } from 'cheerio';
import NativeFile from '@modules/native-file';

// A translation can predate the download or a backup restore. In both cases
// the original chapter has the current local paths in document order.
export async function restoreChapterImages(
  $: CheerioAPI,
  originalPath: string,
  localBook: boolean,
  exporting = false,
) {
  const images = $('img').toArray();
  if (!images.length) return;
  const chapter = originalPath.slice(0, originalPath.lastIndexOf('/'));
  const root = localBook ? chapter.slice(0, chapter.lastIndexOf('/')) : chapter;
  const localImage = (value = '') => {
    const path = value.replace(/^file:\/\//i, '');
    if (!path.startsWith(root + '/')) return;
    const name = path.slice(root.length + 1);
    if (!/^[^/\\%?#\0]+\.(png|jpe?g|gif|webp|avif|svg)$/i.test(name)) return;
    return 'file://' + path;
  };
  let originals: (string | undefined)[] = [];
  if (images.some(img => !localImage($(img).attr('src')))) {
    try {
      const source = load(await NativeFile.readFile(originalPath));
      originals = source('img')
        .toArray()
        .map(img => localImage(source(img).attr('src')));
    } catch {
      // Translation-only offline chapters can outlive their source download.
    }
  }
  images.forEach((img, i) => {
    const image = $(img);
    const path = localImage(image.attr('src')) ?? originals[i];
    if (path) image.attr('src', path).removeAttr('srcset');
    else if (exporting) image.remove();
    // Old caches sometimes put the image inside a block hidden in
    // translated-only mode. Keep one visible copy in the same paragraph pair.
    const parent = image.closest('.original-text');
    if (parent.length) parent.before(image);
  });
}

export async function repairCachedImages(
  html: string,
  originalPath: string,
  localBook: boolean,
) {
  if (!/<img\b/i.test(html)) return html;
  const $ = load(html);
  await restoreChapterImages($, originalPath, localBook);
  return $('body').html() ?? '';
}
