import { splitLongText } from '../engine';

describe('splitLongText with emoji', () => {
  it('never cuts a surrogate pair in half', () => {
    const emoji = '\uD83D\uDE00';
    const text = 'a'.repeat(3999) + emoji + 'b'.repeat(10);

    const pieces = splitLongText(text, 4000);

    expect(pieces.length).toBeGreaterThan(1);
    pieces.forEach(piece => {
      expect(piece.length).toBeLessThanOrEqual(4000);
      expect(() => encodeURIComponent(piece)).not.toThrow();
    });
    expect(pieces.join('')).toBe(text);
  });
});
