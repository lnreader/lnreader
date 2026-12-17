import { DYNAMIC_THEME_ID } from '@theme/dynamic';
import { E_PAPER_THEME_ID } from '@theme/md3';

export const supportsCustomThemeColor = (themeId: number): boolean =>
  themeId !== DYNAMIC_THEME_ID && themeId !== E_PAPER_THEME_ID;

export const normalizeThemeSeed = (color?: string): string | undefined => {
  if (!color || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) {
    return undefined;
  }

  if (color.length === 4) {
    return color.replace(/[0-9a-f]/gi, digit => digit.repeat(2));
  }

  return color.slice(0, 7);
};
