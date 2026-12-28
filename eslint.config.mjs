import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import boundaries from 'eslint-plugin-boundaries';
import tseslint from 'typescript-eslint';

// Paquet autorisé à importer -> paquets qu'il peut importer (lui-même toujours autorisé).
const DEPENDENCIES = {
  domain: [],
  contracts: [],
  i18n: [],
  config: ['domain'],
  observability: ['config', 'domain'],
  mail: [],
  payment: [],
  compliance: ['domain', 'db'],
  db: ['domain', 'config'],
  pricing: ['domain', 'compliance', 'db', 'i18n'],
  ui: ['i18n'],
  'app-web': ['ui', 'i18n', 'domain', 'contracts', 'config', 'compliance'],
  'app-api': ['db', 'domain', 'contracts', 'config', 'observability', 'compliance', 'i18n', 'pricing', 'mail', 'payment'],
  'app-worker': ['db', 'contracts', 'config', 'observability', 'i18n', 'mail', 'payment'],
};

const elements = Object.keys(DEPENDENCIES).map((type) => ({
  type,
  pattern: type.startsWith('app-') ? `apps/${type.slice(4)}` : `packages/${type}`,
}));

const HEX_MESSAGE =
  'Couleur hexadécimale interdite hors packages/ui/src/styles/tokens.css. Utilisez var(--token).';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', '**/coverage/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            'packages/db/*.config.ts',
            'apps/api/*.config.ts',
            'apps/worker/*.config.ts',
            'playwright.config.ts',
          ],
          defaultProject: 'tsconfig.base.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { boundaries },
    settings: {
      'boundaries/root-path': import.meta.dirname,
      'boundaries/elements': elements,
      'import/resolver': {
        typescript: { project: `${import.meta.dirname}/tsconfig.base.json` },
      },
    },
    rules: {
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-floating-promises': 'error',
      'no-restricted-syntax': [
        'error',
        { selector: 'Literal[value=/#[0-9a-fA-F]{3,8}/]', message: HEX_MESSAGE },
        { selector: 'TemplateElement[value.raw=/#[0-9a-fA-F]{3,8}/]', message: HEX_MESSAGE },
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML est interdit (spec 19.5).',
        },
      ],
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: Object.entries(DEPENDENCIES).map(([type, allowed]) => ({
            from: { element: { type } },
            allow: { to: { element: { type: [type, ...allowed] } } },
          })),
        },
      ],
    },
  },
  {
    files: ['packages/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'next',
                'next/*',
                'react',
                'react-dom',
                '@nestjs/*',
                'drizzle-orm',
                'drizzle-orm/*',
                'pg',
              ],
              message: 'Le domaine reste pur : ni framework web ni ORM.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  prettier,
);
