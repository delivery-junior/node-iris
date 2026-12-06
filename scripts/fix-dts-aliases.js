#!/usr/bin/env node
/**
 * tsc 는 선언 파일(.d.ts)의 경로 별칭(`@/...`)을 바꾸지 않습니다.
 * 패키지를 설치한 쪽에서는 `@/...` 를 찾을 수 없어 타입이 any 로 떨어지므로,
 * 빌드 뒤에 dist 의 .d.ts 안 `@/...` 를 상대 경로로 바꿉니다.
 * (.js 는 런타임에 module-alias 가 처리하므로 건드리지 않습니다.)
 */
const fs = require('fs');
const path = require('path');

const distDir = path.resolve(__dirname, '..', 'dist');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

if (!fs.existsSync(distDir)) {
  console.error('dist 가 없습니다. 먼저 tsc 를 실행하세요.');
  process.exit(1);
}

let changed = 0;
for (const file of walk(distDir)) {
  const source = fs.readFileSync(file, 'utf8');
  const next = source.replace(
    /((?:from\s+|import\(\s*)['"])@\/([^'"]+)(['"])/g,
    (_match, head, target, tail) => {
      let rel = path
        .relative(path.dirname(file), path.join(distDir, target))
        .split(path.sep)
        .join('/');
      if (!rel.startsWith('.')) rel = './' + rel;
      return head + rel + tail;
    }
  );
  if (next !== source) {
    fs.writeFileSync(file, next);
    changed++;
  }
}

console.log(`fix-dts-aliases: ${changed} declaration file(s) rewritten`);
