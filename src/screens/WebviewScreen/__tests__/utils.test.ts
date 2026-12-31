import { isOnSite, parseAddress } from '../utils';

describe('parseAddress', () => {
  it.each([
    ['https://example.com/novel', 'https://example.com/novel'],
    ['http://example.com', 'http://example.com/'],
    ['  example.com/novel  ', 'https://example.com/novel'],
    ['example.com:8080/a', 'https://example.com:8080/a'],
    ['localhost:3000', 'https://localhost:3000/'],
    ['HTTPS://Example.com', 'https://example.com/'],
  ])('accepts %p', (input, expected) => {
    expect(parseAddress(input)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    'https://',
    'exa mple.com',
    'javascript:alert(1)',
    'file:///sdcard/novel.html',
    'data:text/html,<p>hi</p>',
    'intent://scan#Intent;end',
    'about:blank',
  ])('rejects %p', input => {
    expect(parseAddress(input)).toBeUndefined();
  });
});

describe('isOnSite', () => {
  const sites = ['https://www.example.com/', undefined];

  it.each([
    'https://example.com/login',
    'http://www.example.com/',
    'https://m.example.com/novel/1',
  ])('matches %p', url => {
    expect(isOnSite(url, sites)).toBe(true);
  });

  it.each([
    'https://accounts.google.com/o/oauth2',
    'https://example.com.evil.net/',
    'https://notexample.com/',
    'about:blank',
    'not a url',
  ])('does not match %p', url => {
    expect(isOnSite(url, sites)).toBe(false);
  });

  it('matches any of the given sites', () => {
    expect(
      isOnSite('https://cdn.other.org/page', [
        'https://example.com',
        'https://other.org/novel/1',
      ]),
    ).toBe(true);
  });
});
