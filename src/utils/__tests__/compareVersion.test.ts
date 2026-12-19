import { newer } from '../compareVersion';

it.each([
  ['1.2.1', '1.2', true],
  ['1.2', '1.2.1', false],
  ['1.2', '1.2.0', false],
  ['1.2.0', '1.2', false],
  ['v1.10.0', '1.9.9', true],
  ['1.4.0+build.8', '1.4.0', false],
  ['1.4.0', '1.4.0-rc.1', true],
  ['1.4.0-rc.1', '1.4.0', false],
  ['1.4.0-rc.10', '1.4.0-rc.2', true],
  ['unknown', '1.0.0', false],
])('compares %s with %s', (left, right, expected) => {
  expect(newer(left, right)).toBe(expected);
});
