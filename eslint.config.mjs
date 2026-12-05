import vitals from 'eslint-config-next/core-web-vitals'
import ts from 'eslint-config-next/typescript'

// The database layer: only src/db and src/repos speak Drizzle and SQL. Code that has moved onto
// the repositories is listed here, so it stays there (one module after another joins the list).
const ON_REPOSITORIES = ['src/server/idempotency.ts', 'src/server/session.ts', 'src/modules/push/**', 'src/modules/account/**', 'src/app/api/v1/auth/**', 'src/app/api/v1/health/**', 'src/app/api/v1/me/sessions/**', 'src/modules/foods/service.ts', 'src/modules/diary/service.ts', 'src/modules/diary/companions.ts', 'src/modules/diary/average.ts', 'src/modules/diary/autoplan.ts', 'src/modules/foods/servings.ts', 'src/modules/recipes/**', 'src/modules/supplements/**', 'src/modules/integration/**', 'src/modules/ai/**', 'src/modules/imports/**', 'src/modules/checkin/**', 'src/modules/analytics/**', 'src/app/api/v1/analytics/**', 'src/app/api/v1/diary/shopping/**', 'src/app/api/v1/me/progress/**']

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'db/**', 'coverage/**', 'playwright-report/**', 'test-results/**', 'e2e/.tmp/**', 'public/sw.js', 'mobile/node_modules/**', 'mobile/ios/**', 'mobile/www/**'] },
  ...vitals,
  ...ts,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ON_REPOSITORIES,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'drizzle-orm', message: 'Queries live in src/repos; call a repository instead.' },
            { name: '@/db/schema', allowTypeImports: true, message: 'Tables are for src/repos; import only types here.' },
          ],
          patterns: [{ group: ['drizzle-orm/*'], message: 'Queries live in src/repos; call a repository instead.' }],
        },
      ],
    },
  },
  {
    // inside the repositories, the writes PostgreSQL and MariaDB spell differently go through the dialect
    files: ['src/repos/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='returning']", message: 'Use dialect.insertReturning / updateReturning / deleteReturning.' },
        { selector: "CallExpression[callee.property.name=/^onConflictDo/]", message: 'Use dialect.upsert / insertOrIgnore / claim.' },
        { selector: "CallExpression[callee.property.name='onDuplicateKeyUpdate']", message: 'Use dialect.upsert.' },
      ],
    },
  },
]

export default config
