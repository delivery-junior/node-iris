/**
 * Node 내장 커버리지는 테스트 중에 불러온 파일만 셉니다. 빠진 파일 없이 재도록
 * dist/ 의 모든 모듈을 한 번씩 불러오고, 패키지에 함께 들어 있는 예시 컨트롤러도 만들어 봅니다.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BaseController } from '../dist';

const dist = path.join(__dirname, '..', 'dist');

function jsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return jsFiles(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}

test('dist 의 모든 모듈을 오류 없이 불러온다', () => {
  const files = jsFiles(dist);
  assert.ok(files.length > 30, `dist 모듈 수: ${files.length}`);
  for (const file of files) {
    assert.doesNotThrow(() => require(file), path.relative(dist, file));
  }
});

test('예시 컨트롤러(src/controllers)는 BaseController 를 상속하고 만들 수 있다', () => {
  const dir = path.join(dist, 'controllers');
  const names = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('Controller.js') && f !== 'BaseController.js');
  assert.ok(names.length >= 9);
  for (const f of names) {
    const name = f.replace(/\.js$/, '');
    const Ctor = require(path.join(dir, f))[name];
    assert.equal(typeof Ctor, 'function', name);
    assert.ok(new Ctor() instanceof BaseController, name);
  }
});

test('공개 진입점(dist/index)과 하위 묶음이 내보내는 이름은 모두 실제 값이 있다', () => {
  const entries: Array<[string, Record<string, unknown>]> = [
    ['index', require('../dist')],
    ['decorators', require('../dist/decorators')],
    ['types/models', require('../dist/types/models')],
    ['types', require('../dist/types')],
  ];
  for (const [entry, mod] of entries) {
    const names = Object.keys(mod).filter((n) => n !== '__esModule');
    assert.ok(names.length > 0, entry);
    for (const name of names) {
      // 다시 내보낸 이름은 getter 이므로 읽어 봐야 실제로 연결됐는지 알 수 있음
      assert.notEqual(mod[name], undefined, `${entry}: ${name}`);
    }
  }
});
