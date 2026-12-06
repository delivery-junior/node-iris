// ESLint 9 flat config. CI 에서 `pnpm run lint` 를 실행하며, 오류가 하나라도 있으면 실패합니다.
const tseslint = require('@typescript-eslint/eslint-plugin');

module.exports = [
  ...tseslint.configs['flat/recommended'],
  {
    files: ['src/**/*.ts'],
    rules: {
      // catch (error) 처럼 일부러 받지 않는 예외 변수는 허용
      '@typescript-eslint/no-unused-vars': [
        'error',
        { caughtErrors: 'none', argsIgnorePattern: '^_' },
      ],
      // 데코레이터 메타데이터·공개 타입에서 Function / {} 를 쓰는 기존 API 는 유지
      '@typescript-eslint/no-unsafe-function-type': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      // `import x = require('x')` (TypeScript import-equals) 는 허용
      '@typescript-eslint/no-require-imports': [
        'error',
        { allowAsImport: true },
      ],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
];
