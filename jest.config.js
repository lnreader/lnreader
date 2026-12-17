// jest.config.js

// Pin a zone west of UTC so date logic that confuses UTC and local days fails
// in CI (which runs in UTC) instead of only on users' devices.
// Windows SQLite reads the CRT timezone format. PST8PDT gives it the same
// Pacific dates as Node, including summer time.
process.env.TZ = process.platform === 'win32' ? 'PST8PDT' : 'America/Los_Angeles';
const baseModuleNameMapper = {
  '^@components$': '<rootDir>/src/components/index',
  '^@components/(.*)$': '<rootDir>/src/components/$1',
  '^@database/(.*)$': '<rootDir>/src/database/$1',
  '^@hooks$': '<rootDir>/src/hooks/index',
  '^@hooks/(.*)$': '<rootDir>/src/hooks/$1',
  '^@screens/(.*)$': '<rootDir>/src/screens/$1',
  '^@i18n/(.*)$': '<rootDir>/src/i18n/$1',
  '^@theme/(.*)$': '<rootDir>/src/theme/$1',
  '^@utils/(.*)$': '<rootDir>/src/utils/$1',
  '^@plugins/(.*)$': '<rootDir>/src/plugins/$1',
  '^@services/(.*)$': '<rootDir>/src/services/$1',
  '^@navigators/(.*)$': '<rootDir>/src/navigators/$1',
  '^@native/(.*)$': '<rootDir>/src/native/$1',
  '^@api/(.*)$': '<rootDir>/src/api/$1',
  '^@type/(.*)$': '<rootDir>/src/type/$1',
  '^@specs/(.*)$': '<rootDir>/specs/$1',
  '^@modules/nitro-epub$': '<rootDir>/modules/nitro-epub/src/index',
  '^@modules/nitro-tts$': '<rootDir>/modules/nitro-tts/src/index',
  '^@modules/nitro-chapter-list$':
    '<rootDir>/modules/nitro-chapter-list/src/index',
  '^@modules/(.*)$': '<rootDir>/modules/$1',
  '^@test-utils$': '<rootDir>/test/test-utils',
  '^@env$': '<rootDir>/src/generated/build-info',
  // Mock static assets
  '\\.(jpg|jpeg|png|gif|webp|svg)$': '<rootDir>/test/mocks/fileMock.js',
};

const baseTransform = {
  '^.+\\.(js|jsx|ts|tsx)$': 'babel-jest',
};

const baseTransformIgnorePatterns = [
  // 'node_modules/(?!(.pnpm/|@op-engineering|drizzle-orm|lodash-es|@babel/runtime))',
  'node_modules/(?!(?:.pnpm/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|@material/material-color-utilities|@pchmn/expo-material3-theme|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|color|@op-engineering|drizzle-orm|lodash-es|@lodev09/react-native-true-sheet|@noble/hashes|webdav|htmlparser2|entities|domhandler|domutils|domelementtype|dom-serializer))',
];

module.exports = {
  moduleDirectories: ['node_modules'],
  projects: [
    // --- Project 1: Database / pure logic tests (node environment) ---
    {
      displayName: 'db',
      testEnvironment: 'node',
      // Include shared source dependencies when selecting related tests.
      roots: ['<rootDir>/src'],
      testMatch: ['<rootDir>/src/database/**/__tests__/**/*.test.ts'],
      moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
      transform: baseTransform,
      transformIgnorePatterns: baseTransformIgnorePatterns,
      moduleNameMapper: baseModuleNameMapper,
      setupFilesAfterEnv: ['<rootDir>/src/database/queries/__tests__/setup.ts'],
      collectCoverageFrom: [
        'src/database/queries/**/*.ts',
        '!src/database/queries/**/__tests__/**',
      ],
    },

    // --- Project 2: React Native component / hook / integration tests ---
    {
      displayName: 'rn',
      preset: 'jest-expo',
      roots: ['<rootDir>/src'],
      testMatch: [
        '**/__tests__/**/*.test.tsx',
        // Also pick up non-db .test.ts (hooks, utils, services)
        '**/__tests__/**/*.test.ts',
      ],
      testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/database/'],
      moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
      transform: baseTransform,
      transformIgnorePatterns: baseTransformIgnorePatterns,
      moduleNameMapper: baseModuleNameMapper,
      setupFiles: ['<rootDir>/test/mocks/index.js'],
      setupFilesAfterEnv: ['<rootDir>/test/setup/jest.ts'],
      collectCoverageFrom: [
        'src/**/*.{ts,tsx}',
        '!src/database/queries/**/__tests__/**',
        '!src/**/__tests__/**',
      ],
    },
  ],

  // Global settings
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  testTimeout: 10000,
  clearMocks: true,
  restoreMocks: true,
  verbose: true,
};
