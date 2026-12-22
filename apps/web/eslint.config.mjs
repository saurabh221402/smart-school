import next from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

/**
 * FR-I18N-01: no hard-coded user-facing strings in JSX. Punctuation and symbols are allowed;
 * words must come from translation files.
 */
const noLiterals = {
  'react/jsx-no-literals': ['error', { noStrings: false, ignoreProps: true, allowedStrings: ['–', '·', '→', '/', '₹', '%', ':', '(', ')', '404', '⌘K', '#', '-'] }],
};

export default [
  ...next,
  ...nextTs,
  { ignores: ['.next/**', 'next-env.d.ts', 'playwright-report/**'] },
  { files: ['src/**/*.tsx'], rules: { ...noLiterals, '@typescript-eslint/no-explicit-any': 'error' } },
];
