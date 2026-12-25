import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
export default tseslint.config({ ignores: ['dist', 'public/ort'] }, js.configs.recommended, ...tseslint.configs.recommended, { files: ['**/*.{ts,tsx}'], languageOptions: { globals: {...globals.browser, ...globals.es2020} }, plugins: {'react-hooks': reactHooks, 'react-refresh': reactRefresh}, rules: {...reactHooks.configs.recommended.rules, 'react-refresh/only-export-components': ['warn', {allowConstantExport: true}] } }, { files: ['scripts/**/*.mjs'], languageOptions: { globals: {...globals.node, ...globals.browser} } }, { files: ['public/sw.js'], languageOptions: { globals: globals.serviceworker } });
