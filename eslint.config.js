const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const eslintOnlyRules = new Set([
  'no-dupe-args',
  'react/no-deprecated',
  'react/require-render-return',
  'react-hooks/config',
  'react-hooks/gating',
]);

// Preserve Expo's import resolution and rules Oxlint does not cover.
module.exports = defineConfig([
  globalIgnores([
    'android/**',
    'ios/**',
    'node_modules/**',
    '.expo/**',
    'dist/**',
    'coverage/**',
    'assets/**',
  ]),
  ...expoConfig.map(config =>
    config.rules
      ? {
          ...config,
          rules: Object.fromEntries(
            Object.entries(config.rules).filter(
              ([rule]) =>
                rule.startsWith('import/') || eslintOnlyRules.has(rule),
            ),
          ),
        }
      : config,
  ),
]);
