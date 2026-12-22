import { createRequire } from 'node:module';

const requireFromLint = createRequire(new URL('./tools/lint/package.json', import.meta.url));
const tseslint = requireFromLint('typescript-eslint');

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'examples/**', 'schema/**', 'tools/lint/**', '.agents/**', 'uat/.runs/**'],
  },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts', 'e2e/**/*.ts', 'vite.config.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
);
