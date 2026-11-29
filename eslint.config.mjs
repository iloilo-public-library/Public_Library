import js from '@eslint/js';
import next from '@next/eslint-plugin-next';

export default [
  js.configs.recommended,
  {
    plugins: { '@next/next': next },
    rules: { ...next.configs.recommended.rules },
  },
  { ignores: ['.next/**', 'node_modules/**', 'dist/**', 'check_i18n.js', 'legacy-flask/**', 'tests/**', '**/*.ts', '**/*.tsx'] },
];