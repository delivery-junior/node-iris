#!/usr/bin/env node
/**
 * README.md 와 docs/*.md 의 ```ts 코드 블록을 꺼내 빌드 결과물(dist)에 대해 타입 검사합니다.
 * 시그니처 설명처럼 컴파일할 수 없는 블록은 ```typescript 로 적으면 검사하지 않습니다.
 *
 * 사용: npm run build && npm run check:docs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const docs = [
  path.join(root, 'README.md'),
  ...fs
    .readdirSync(path.join(root, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.join(root, 'docs', f)),
];

if (!fs.existsSync(path.join(root, 'dist', 'index.d.ts'))) {
  console.error('dist 가 없습니다. 먼저 npm run build 를 실행하세요.');
  process.exit(1);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-iris-doc-samples-'));
const files = [];

for (const doc of docs) {
  const text = fs.readFileSync(doc, 'utf8');
  const re = /^```ts\n([\s\S]*?)^```/gm;
  let match;
  let index = 0;
  while ((match = re.exec(text))) {
    index++;
    const line = text.slice(0, match.index).split('\n').length;
    const name = `${path.basename(doc, '.md')}-${String(index).padStart(2, '0')}-L${line}.ts`;
    fs.writeFileSync(path.join(outDir, name), `${match[1]}\nexport {};\n`);
    files.push(name);
  }
}

// 문서에서 './controllers/…' 로 불러오는 예시용 컨트롤러
fs.mkdirSync(path.join(outDir, 'controllers'));
for (const name of ['HelloController', 'PingController']) {
  fs.writeFileSync(
    path.join(outDir, 'controllers', `${name}.ts`),
    `import { BaseController, MessageController } from '@delivery-junior/node-iris';\n` +
      `@MessageController\nexport class ${name} extends BaseController {}\n`
  );
}

fs.writeFileSync(
  path.join(outDir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        module: 'commonjs',
        moduleResolution: 'node',
        lib: ['ES2020'],
        strict: true,
        esModuleInterop: true,
        skipLibCheck: false,
        experimentalDecorators: true,
        noEmit: true,
        typeRoots: [path.join(root, 'node_modules', '@types')],
        types: ['node'],
        baseUrl: '.',
        paths: { '@delivery-junior/node-iris': [path.join(root, 'dist', 'index')] },
      },
      include: ['./**/*.ts'],
    },
    null,
    2
  )
);

const tsc = require.resolve('typescript/bin/tsc', { paths: [root] });
const result = spawnSync(process.execPath, [tsc, '-p', path.join(outDir, 'tsconfig.json')], {
  stdio: 'inherit',
});

if (result.status === 0) {
  console.log(`check-doc-samples: ${files.length} code block(s) OK`);
  fs.rmSync(outDir, { recursive: true, force: true });
} else {
  console.error(`check-doc-samples: failed (samples kept in ${outDir})`);
}
process.exit(result.status ?? 1);
