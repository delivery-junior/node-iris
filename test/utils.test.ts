/**
 * 유틸리티: ID 변환·JSON 파싱·배열 도우미, Config, EventEmitter, Logger.
 * 네트워크 요청은 하지 않습니다. 로그 파일은 임시 폴더에만 씁니다.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ErrorContext, Logger } from '../dist';
import {
  chunk,
  deepClone,
  idToBigInt,
  idToString,
  isDefined,
  parseAndValidateNumber,
  parseIdSafely,
  range,
  retry,
  safeJsonParse,
  safeJsonParseWithReviver,
  sleep,
  toSafeId,
} from '../dist/utils';
import { Config } from '../dist/utils/config';
import { EventEmitter } from '../dist/utils/event-emitter';
import { winstonLogger } from '../dist/utils/logger';

test('retry: 성공할 때까지 지수 간격으로 다시 시도하고, 끝내 실패하면 마지막 오류', async () => {
  let n = 0;
  const started = Date.now();
  const value = await retry(
    async () => {
      if (++n < 3) throw new Error(`실패${n}`);
      return '성공';
    },
    3,
    5
  );
  assert.equal(value, '성공');
  assert.equal(n, 3);
  assert.ok(Date.now() - started >= 5 + 10 - 2, '5ms, 10ms 기다림');

  let m = 0;
  await assert.rejects(
    retry(
      async () => {
        throw new Error(`실패${++m}`);
      },
      2,
      1
    ),
    /실패2/
  );
  assert.equal(m, 2);
  await sleep(1);
});

test('deepClone: 날짜·배열·중첩 객체를 원본과 분리해 복사한다', () => {
  const date = new Date(1_700_000_000_000);
  const src = { a: [1, { b: 2 }], d: date, n: null, s: 'x' };
  const copy = deepClone(src);
  assert.deepEqual(copy, src);
  assert.notEqual(copy.a, src.a);
  assert.notEqual(copy.a[1], src.a[1]);
  assert.notEqual(copy.d, date);
  assert.equal(copy.d.getTime(), date.getTime());
  (copy.a[1] as any).b = 3;
  assert.equal((src.a[1] as any).b, 2);
  const inherited = Object.create({ hidden: 1 });
  inherited.own = 2;
  assert.deepEqual(deepClone(inherited), { own: 2 });
  assert.equal(deepClone(5), 5);
});

test('chunk / range / isDefined', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 3), []);
  assert.deepEqual(range(3), [0, 1, 2]);
  assert.deepEqual(range(2, 5), [2, 3, 4]);
  assert.deepEqual(range(5, 0, -2), [5, 3, 1]);
  assert.deepEqual(range(0, 3, 0.5).length, 6);
  assert.equal(isDefined(0), true);
  assert.equal(isDefined(''), true);
  assert.equal(isDefined(null), false);
  assert.equal(isDefined(undefined), false);
});

test('ID 변환: 큰 정수도 정밀도를 잃지 않는다', () => {
  const big = '12345678901234567890';
  assert.equal(parseIdSafely(big), 12345678901234567890n);
  assert.equal(parseIdSafely('1.5'), 1.5);
  assert.equal(parseAndValidateNumber('2.5'), 2.5);
  assert.throws(() => parseAndValidateNumber(big), /Cannot safely convert/);
  assert.equal(idToString(5n), '5');
  assert.equal(idToString(5), '5');
  assert.equal(idToString('5'), '5');
  assert.equal(idToBigInt(7n), 7n);
  assert.equal(idToBigInt(7.9), 7n);
  assert.equal(idToBigInt(big), 12345678901234567890n);
  assert.equal(toSafeId(3.2), 3n);
  assert.equal(toSafeId('3'), 3n);
  assert.throws(() => toSafeId('abc'));
});

test('safeJsonParseWithReviver: 정수는 BigInt, 소수는 number, 너무 큰 소수는 문자열', () => {
  const parsed = safeJsonParseWithReviver(
    '{"id":12345678901234567890,"x":1.5,"y":1e400}'
  );
  assert.equal(parsed.id, 12345678901234567890n);
  assert.equal(parsed.x, 1.5);
  assert.equal(parsed.y, '1e400');
  // lossless-json 이 못 읽는 입력은 JSON.parse 로 다시 시도 → 그래도 실패하면 예외
  assert.throws(() => safeJsonParseWithReviver('{깨짐'));
  assert.deepEqual(safeJsonParse('{깨짐', { 기본: true }), { 기본: true });
  assert.deepEqual(safeJsonParse('[1]', []), [1n]);
});

test('Config: IRIS_URL 이 없으면 예외, 있으면 환경 변수를 읽고 update 로 바꿀 수 있다', () => {
  const saved = { ...process.env };
  try {
    (Config as any).instance = undefined;
    delete process.env.IRIS_URL;
    assert.throws(() => Config.getInstance(), /IRIS_URL/);

    process.env.IRIS_URL = 'http://127.0.0.1:3000';
    process.env.MAX_WORKERS = '4';
    process.env.BANNED_USERS = ' 1, 2 ';
    const config = Config.getInstance();
    assert.equal(Config.getInstance(), config, '싱글턴');
    assert.equal(config.irisUrl, 'http://127.0.0.1:3000');
    assert.equal(config.maxWorkers, 4);
    assert.deepEqual(config.bannedUsers, ['1', '2']);
    assert.equal(config.get('maxWorkers'), 4);
    const all = config.getAll();
    all.maxWorkers = 99;
    assert.equal(config.maxWorkers, 4, 'getAll 은 복사본');
    config.update('bannedUsers', undefined);
    assert.deepEqual(config.bannedUsers, []);

    (Config as any).instance = undefined;
    delete process.env.MAX_WORKERS;
    delete process.env.BANNED_USERS;
    const plain = Config.getInstance();
    assert.equal(plain.maxWorkers, undefined);
    assert.deepEqual(plain.bannedUsers, []);
  } finally {
    process.env = saved;
    (Config as any).instance = undefined;
  }
});

test('EventEmitter: on/once/off 와 리스너 조회', async () => {
  const ee = new EventEmitter({ parallelExecution: false });
  const got: string[] = [];
  const a = (x: string) => {
    got.push('a' + x);
  };
  ee.on('e', a);
  ee.once('e', (x: string) => {
    got.push('once' + x);
  });
  assert.equal(ee.listenerCount('e'), 2);
  assert.equal(ee.listeners('e').length, 2);
  assert.deepEqual(ee.eventNames(), ['e']);
  ee.emit('e', ['1']);
  ee.emit('e', ['2']);
  ee.emit('없는이벤트');
  await ee.emitAsync('없는이벤트');
  await sleep(5);
  assert.deepEqual(got, ['a1', 'once1', 'a2']);
  ee.off('e', a);
  assert.equal(ee.listenerCount('e'), 0);
  ee.on('x', a);
  ee.removeAllListeners();
  assert.equal(ee.listenerCount('x'), 0);
});

test('EventEmitter: 병렬 실행은 다음 틱에, emitAsync 는 모두 끝날 때까지 기다린다', async () => {
  const ee = new EventEmitter(3);
  const order: string[] = [];
  ee.on('e', async () => {
    await sleep(10);
    order.push('slow');
  });
  ee.on('e', () => {
    order.push('fast');
  });
  ee.emit('e');
  assert.deepEqual(order, [], 'emit 은 바로 실행하지 않음');
  await sleep(30);
  assert.deepEqual(order, ['fast', 'slow']);

  order.length = 0;
  await ee.emitAsync('e');
  assert.deepEqual(order, ['fast', 'slow']);

  const seq = new EventEmitter({ parallelExecution: false, timeout: 0 });
  const seqOrder: number[] = [];
  seq.on('e', async () => {
    await sleep(5);
    seqOrder.push(1);
  });
  seq.on('e', () => {
    seqOrder.push(2);
  });
  await seq.emitAsync('e');
  assert.deepEqual(seqOrder, [1, 2], '순차 실행');
});

test('EventEmitter: 예외와 타임아웃은 error 이벤트(ErrorContext)로, error 핸들러의 예외는 삼킨다', async () => {
  const ee = new EventEmitter({ timeout: 20 });
  const errors: ErrorContext[] = [];
  ee.on('error', (e: ErrorContext) => {
    errors.push(e);
    throw new Error('error 핸들러도 터짐');
  });
  ee.on('boom', () => {
    throw new Error('동기 예외');
  });
  ee.on('slow', () => new Promise<void>(() => {}));

  await ee.emitAsync('boom', [1, 2]);
  await ee.emitAsync('slow');
  await sleep(5);
  assert.equal(errors.length, 2);
  assert.ok(errors[0] instanceof ErrorContext);
  assert.equal(errors[0].event, 'boom');
  assert.equal(errors[0].exception.message, '동기 예외');
  assert.deepEqual(errors[0].args, [1, 2]);
  assert.match(errors[1].exception.message, /Handler timeout for event: slow/);

  // fire-and-forget 경로도 error 로 전달
  ee.emit('boom');
  await sleep(10);
  assert.equal(errors.length, 3);
});

test('Logger: 오류 객체·값·메타를 winston 에 넘기고, 채팅·명령 로그 문구를 만든다', () => {
  const logger = new Logger('테스트', { logLevel: 'debug' });
  const calls: Array<[string, string, any]> = [];
  const fake: any = {};
  for (const level of ['error', 'warn', 'info', 'debug']) {
    fake[level] = (msg: string, meta: any) => calls.push([level, msg, meta]);
  }
  (logger as any).winstonLogger = fake;

  const err = new Error('터짐');
  logger.error('a', err, { k: 1 });
  logger.error('b', { code: 3 });
  logger.error('c', undefined, { only: true });
  logger.warn('w', { x: 1 });
  logger.info('i');
  logger.debug('d');
  logger.chat('MSG | TEXT', '방', '사람', '안녕');
  logger.command('방', '사람', '!핑');
  logger.newMember('방', '새사람');
  logger.delMember('방', '나간사람');

  assert.deepEqual(calls[0], [
    'error',
    '[테스트] a',
    { error: '터짐', stack: err.stack, k: 1 },
  ]);
  assert.deepEqual(calls[1], ['error', '[테스트] b', { error: { code: 3 } }]);
  assert.deepEqual(calls[2], ['error', '[테스트] c', { only: true }]);
  assert.deepEqual(
    calls.slice(3).map(([level, msg]) => [level, msg]),
    [
      ['warn', '[테스트] w'],
      ['info', '[테스트] i'],
      ['debug', '[테스트] d'],
      ['info', '[테스트] [MSG] [TEXT] [방] 사람: 안녕'],
      ['info', '[테스트] [CMD] [방] 사람 executed command: !핑'],
      ['info', '[테스트] [NEWMEM] [방]: 새사람'],
      ['info', '[테스트] [DELMEM] [방]: 나간사람'],
    ]
  );
});

test('Logger: 실제 winston 형식 — 순환 참조·BigInt·함수 메타도 직렬화하고, 채팅 로그는 따로 저장한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-iris-log-'));
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const logger = new Logger('형식', {
      logLevel: 'debug',
      saveChatLogs: true,
    });
    const written: string[] = [];
    const wl = (logger as any).winstonLogger;
    const consoleTransport = wl.transports[0];
    consoleTransport.log = (info: any, next: () => void) => {
      written.push(info[Symbol.for('message')]);
      next();
    };
    const circular: any = { id: 12345678901234567890n, fn() {}, u: undefined };
    circular.self = circular;
    logger.info('메타', circular);
    logger.error('스택', new Error('오류'));
    logger.chat('MSG', '방', '사람', '채팅');
    await sleep(50);

    assert.ok(
      written.some(
        (l) => l.includes('[형식] 메타') && l.includes('"self":"[Circular]"')
      )
    );
    assert.ok(written.some((l) => l.includes('"id":"12345678901234567890"')));
    assert.ok(written.some((l) => l.includes('"fn":"[Function]"')));
    assert.ok(
      written.some(
        (l) => l.includes('[형식] 스택') && l.includes('Error: 오류')
      )
    );

    // 같은 형식을 쓰는 전역 winston 로거도 같은 방식으로 직렬화
    const globalWritten: string[] = [];
    (winstonLogger.transports[0] as any).log = (
      info: any,
      next: () => void
    ) => {
      globalWritten.push(info[Symbol.for('message')]);
      next();
    };
    winstonLogger.info('전역', { big: 1n, self: undefined });
    winstonLogger.error(new Error('전역 오류'));
    await sleep(50);
    assert.ok(
      globalWritten.some((l) => l.includes('전역') && l.includes('"big":"1"'))
    );
    assert.ok(globalWritten.some((l) => l.includes('전역 오류')));

    await sleep(100);
    const chatLog = path.join(dir, 'logs', 'chat.log');
    assert.ok(fs.existsSync(chatLog));
    assert.match(fs.readFileSync(chatLog, 'utf8'), /\[MSG\] \[방\] 사람: 채팅/);
    const appLog = path.join(dir, 'logs', 'app.log');
    if (fs.existsSync(appLog)) {
      assert.doesNotMatch(
        fs.readFileSync(appLog, 'utf8'),
        /\[MSG\]/,
        '채팅은 app.log 에 남기지 않음'
      );
    }
  } finally {
    process.chdir(cwd);
  }
});

test('retry: 시도 횟수를 0 이하로 주어도 한 번은 실행하고, 실패하면 그 오류를 던진다', async () => {
  let calls = 0;
  assert.equal(
    await retry(async () => {
      calls++;
      return 'ok';
    }, 0),
    'ok'
  );
  assert.equal(calls, 1);
  // NaN 도 한 번, 소수는 내림 (2.5 → 두 번)
  let nanCalls = 0;
  await assert.rejects(
    retry(
      async () => {
        nanCalls++;
        throw new Error('NaN');
      },
      Number.NaN,
      1
    )
  );
  assert.equal(nanCalls, 1);
  let fracCalls = 0;
  await assert.rejects(
    retry(
      async () => {
        fracCalls++;
        throw new Error('2.5');
      },
      2.5,
      1
    )
  );
  assert.equal(fracCalls, 2);
  // 이전에는 한 번도 실행하지 않고 undefined 를 던졌음
  await assert.rejects(
    retry(async () => {
      throw new Error('한 번 실패');
    }, 0),
    /한 번 실패/
  );
});

test('EventEmitter.removeAllListeners: 이벤트를 주면 그 이벤트만 지운다', () => {
  const emitter = new EventEmitter();
  emitter.on('a', () => {});
  emitter.on('b', () => {});
  emitter.removeAllListeners('a');
  assert.equal(emitter.listenerCount('a'), 0);
  assert.equal(emitter.listenerCount('b'), 1);
  emitter.removeAllListeners();
  assert.equal(emitter.listenerCount('b'), 0);
});

test('Logger 형식: 메타데이터 직렬화가 실패하면 표시만 남기고, 채팅([MSG]) 로그는 app.log 형식에서 거른다', async () => {
  const unserializable = {
    toJSON() {
      throw new Error('직렬화 불가');
    },
  };
  const consoleOf = (w: any) => w.transports[0];
  const appFileOf = (w: any) => w.transports[1];

  for (const w of [
    (new Logger('형식2', { logLevel: 'debug' }) as any).winstonLogger,
    winstonLogger,
  ]) {
    const written: string[] = [];
    const transport = consoleOf(w);
    const originalLog = transport.log;
    transport.log = (info: any, next: () => void) => {
      written.push(info[Symbol.for('message')]);
      next();
    };
    try {
      w.info('메타 오류', { bad: unserializable });
      await sleep(20);
      assert.ok(
        written.some(
          (l) =>
            l.includes('메타 오류') && l.includes('[메타데이터 직렬화 오류]')
        ),
        written.join('\n')
      );
    } finally {
      transport.log = originalLog;
    }

    // app.log 쪽 형식: [MSG] 가 든 메시지는 버리고, 나머지는 그대로 통과
    const format = appFileOf(w).format;
    assert.equal(
      format.transform({ level: 'info', message: '[MSG] [방] 사람: 채팅' }),
      false
    );
    assert.ok(format.transform({ level: 'info', message: '일반 로그' }));
  }
});
