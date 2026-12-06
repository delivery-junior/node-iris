// Codacy 전용 (Codacy 의 ESLint 는 8.x 라 ESLint 9 flat config 인 eslint.config.js 를 읽지 못합니다).
// 로컬·CI 의 `pnpm run lint`(ESLint 9)는 이 파일을 쓰지 않고 eslint.config.js 를 씁니다.
// 규칙을 바꿀 때는 eslint.config.js 와 이 파일을 같이 고칩니다.
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: { node: true, es2022: true },
  ignorePatterns: ['dist/', 'docs/', 'scripts/', '.github/', 'test/', '*.cjs', '*.js'],
  rules: {
    // catch (error) 처럼 일부러 받지 않는 예외 변수는 허용
    '@typescript-eslint/no-unused-vars': ['error', { caughtErrors: 'none', argsIgnorePattern: '^_' }],
    // 데코레이터 메타데이터·공개 타입에서 Function / {} / any 를 쓰는 기존 공개 API 는 유지
    '@typescript-eslint/ban-types': 'off',
    '@typescript-eslint/no-unsafe-function-type': 'off',
    '@typescript-eslint/no-empty-object-type': 'off',
    '@typescript-eslint/no-explicit-any': 'off',
    // `import x = require('x')` (TypeScript import-equals) 는 허용
    '@typescript-eslint/no-require-imports': ['error', { allowAsImport: true }],
    '@typescript-eslint/no-var-requires': 'off',
    'prefer-const': 'error',
    'no-var': 'error',
  },
};
