/**
 * EventManager 단위 테스트: Bot 없이 EventManager 를 직접 만들어
 * 방 제한 판단 순서, 이벤트 처리 중 예외(이름 조회 실패·오류 전달 실패 등)를 확인합니다.
 * 네트워크 요청은 하지 않습니다. (모든 ID·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AllowedRoom,
  BaseController,
  ChatController,
  DeleteMemberController,
  ErrorController,
  FeedController,
  MessageController,
  NewMemberController,
  OnMessage,
  UnknownController,
} from '../dist';
import { decoratorMetadata, setGlobalDebugLogger } from '../dist/decorators';
import { EventManager } from '../dist/services/bot/EventManager';
import { EventEmitter } from '../dist/utils/event-emitter';
import { Logger } from '../dist/utils/logger';

// 데코레이터 메타데이터 디버그 로그는 끔
setGlobalDebugLogger(new Logger('DecoratorMetadata', { logLevel: 'error' }));

/** 남긴 로그를 기록하는 가짜 Logger */
function fakeLogger() {
  const calls: Array<{ level: string; args: any[] }> = [];
  const record =
    (level: string) =>
    (...args: any[]) => {
      calls.push({ level, args });
    };
  const logger: any = {
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    chat: record('chat'),
    command: record('command'),
    newMember: record('newMember'),
    delMember: record('delMember'),
  };
  const messages = (level: string) =>
    calls.filter((c) => c.level === level).map((c) => String(c.args[0]));
  return { logger, calls, messages };
}

function setup(emitter = new EventEmitter({ parallelExecution: false })) {
  const log = fakeLogger();
  const em = new EventManager(emitter, log.logger);
  return { em, emitter, ...log };
}

/** EventManager 가 쓰는 만큼만 흉내 낸 ChatContext */
function fakeContext(
  opts: {
    roomId?: string;
    name?: string | (() => Promise<string>);
    message?: any;
    mine?: boolean;
  } = {}
): any {
  const name = opts.name ?? '보낸이';
  return {
    room: { name: '방', getIdAsString: () => opts.roomId ?? '100' },
    sender: {
      getName: typeof name === 'function' ? name : async () => name,
    },
    message: opts.message ?? plainMessage('안녕'),
    isMine: () => opts.mine ?? false,
  };
}

function plainMessage(msg: any, overrides: Record<string, any> = {}): any {
  const no = () => false;
  return {
    msg,
    type: 1,
    isStringMessage: () => typeof msg === 'string',
    isFeedMessage: no,
    isEmoticonMessage: no,
    isMobileEmoticonMessage: no,
    isImageMessage: no,
    isVideoMessage: no,
    isAudioMessage: no,
    isFileMessage: no,
    isMapMessage: no,
    isProfileMessage: no,
    isReplyMessage: no,
    ...overrides,
  };
}

test('isRoomAllowed: 메서드 속성 → 메타데이터 맵 → __decoratorMetadata → 클래스 순서로 방 제한을 찾는다', () => {
  const { em } = setup();
  const check = (controller: any, method: Function, roomId: string) =>
    (em as any).isRoomAllowed(controller, method, roomId) as boolean;

  class Plain {}
  const plain = new Plain();

  // 1. 메서드에 직접 붙은 __allowedRooms
  const direct = Object.assign(function direct() {}, {
    __allowedRooms: ['1'],
  });
  assert.equal(check(plain, direct, '1'), true);
  assert.equal(check(plain, direct, '2'), false);

  // 2. 데코레이터 메타데이터 맵 (함수 속성은 없음)
  const fromMap = function fromMap() {};
  decoratorMetadata.set(fromMap, {
    commands: [],
    hasDecorators: true,
    allowedRooms: ['10'],
  });
  assert.equal(check(plain, fromMap, '10'), true);
  assert.equal(check(plain, fromMap, '11'), false);

  // 맵에 항목은 있지만 방 제한이 없으면 다음 방법으로 넘어감
  const mapWithoutRooms = function mapWithoutRooms() {};
  decoratorMetadata.set(mapWithoutRooms, { commands: [], hasDecorators: true });
  assert.equal(check(plain, mapWithoutRooms, 'any'), true);

  // 3. 함수의 __decoratorMetadata 속성
  const fromProp = Object.assign(function fromProp() {}, {
    __decoratorMetadata: { allowedRooms: ['20'] },
  });
  assert.equal(check(plain, fromProp, '20'), true);
  assert.equal(check(plain, fromProp, '21'), false);
  const propWithoutRooms = Object.assign(function propWithoutRooms() {}, {
    __decoratorMetadata: { commands: [] },
  });
  assert.equal(check(plain, propWithoutRooms, 'any'), true);

  // 4. 클래스에 붙은 __allowedRooms
  class Restricted {
    static __allowedRooms = ['30'];
  }
  const restricted = new Restricted();
  const bare = function bare() {};
  assert.equal(check(restricted, bare, '30'), true);
  assert.equal(check(restricted, bare, '31'), false);

  // 제한이 하나도 없으면 허용
  assert.equal(check(plain, bare, 'any'), true);
});

test('isRoomAllowed: 여러 곳에 방 제한이 있으면 앞선 방법(메서드 속성)이 이긴다', () => {
  const { em } = setup();
  const check = (controller: any, method: Function, roomId: string) =>
    (em as any).isRoomAllowed(controller, method, roomId) as boolean;

  class Restricted {
    static __allowedRooms = ['class'];
  }
  const restricted = new Restricted();
  const all = Object.assign(function all() {}, {
    __allowedRooms: ['direct'],
    __decoratorMetadata: { allowedRooms: ['prop'] },
  });
  decoratorMetadata.set(all, {
    commands: [],
    hasDecorators: true,
    allowedRooms: ['map'],
  });
  assert.equal(check(restricted, all, 'direct'), true);
  for (const other of ['map', 'prop', 'class']) {
    assert.equal(check(restricted, all, other), false, other);
  }

  // 메서드 속성이 없으면 메타데이터 맵이 속성·클래스보다 먼저
  const noDirect = Object.assign(function noDirect() {}, {
    __decoratorMetadata: { allowedRooms: ['prop'] },
  });
  decoratorMetadata.set(noDirect, {
    commands: [],
    hasDecorators: true,
    allowedRooms: ['map'],
  });
  assert.equal(check(restricted, noDirect, 'map'), true);
  assert.equal(check(restricted, noDirect, 'prop'), false);
  assert.equal(check(restricted, noDirect, 'class'), false);

  // 맵에도 없으면 __decoratorMetadata 가 클래스보다 먼저
  const propOnly = Object.assign(function propOnly() {}, {
    __decoratorMetadata: { allowedRooms: ['prop'] },
  });
  assert.equal(check(restricted, propOnly, 'prop'), true);
  assert.equal(check(restricted, propOnly, 'class'), false);
});

test('registerControllerMethods: 등록되지 않은 컨트롤러는 클래스 이름으로 이벤트 종류를 짐작하고, 모르면 경고한다', async () => {
  const { em, emitter, messages } = setup();

  // 데코레이터 없이 이름만으로 추정
  class SomethingChatHandler extends BaseController {}
  em.registerControllerMethods(new SomethingChatHandler());
  assert.equal(emitter.listenerCount('chat'), 1);

  class Nothing extends BaseController {}
  em.registerControllerMethods(new Nothing());
  assert.ok(
    messages('warn').some((m) => m.includes('Could not determine event type'))
  );
});

test('message: 보낸이 이름이 비어 있으면 Unknown 으로 로그를 남긴다', async () => {
  const { em, emitter, calls } = setup();
  @MessageController
  class NamelessMessages extends BaseController {}
  em.registerControllerMethods(new NamelessMessages());

  await emitter.emitAsync('message', [fakeContext({ name: '' })]);
  const chat = calls.find((c) => c.level === 'chat');
  assert.ok(chat);
  assert.equal(chat.args[2], 'Unknown');
});

test('new_member / del_member / feed: 보낸이 이름 조회가 실패하면 로그만 남기고 끝난다', async () => {
  const { em, emitter, messages } = setup();
  const ran: string[] = [];

  @NewMemberController
  class Joins extends BaseController {
    @OnMessage
    async any() {
      ran.push('join');
    }
  }
  @DeleteMemberController
  class Leaves extends BaseController {
    @OnMessage
    async any() {
      ran.push('leave');
    }
  }
  @FeedController
  class Feeds extends BaseController {
    @OnMessage
    async any() {
      ran.push('feed');
    }
  }
  em.registerControllerMethods(new Joins());
  em.registerControllerMethods(new Leaves());
  em.registerControllerMethods(new Feeds());

  const broken = fakeContext({
    name: async () => {
      throw new Error('이름 조회 실패');
    },
  });
  await emitter.emitAsync('new_member', [broken]);
  await emitter.emitAsync('del_member', [broken]);
  await emitter.emitAsync('feed', [broken]);

  assert.deepEqual(ran, [], '이름을 모르면 핸들러까지 가지 않음');
  const errors = messages('error');
  assert.ok(errors.includes('Error in new member handler'));
  assert.ok(errors.includes('Error in delete member handler'));
  assert.ok(errors.includes('Error in feed handler'));
});

test('feed: 피드가 아닌 메시지는 Unknown FeedType, 이름이 없으면 System 으로 기록하고, 방 제한·예외를 처리한다', async () => {
  const { em, emitter, calls, messages } = setup();
  const ran: string[] = [];
  const thrown: any[] = [];
  emitter.on('error', (ctx: any) => {
    thrown.push(ctx);
  });

  @FeedController
  class Feeds extends BaseController {
    // @OnMessage 가 아닌 일반 데코레이터 메서드 (decorated methods 경로)
    @AllowedRoom(['100'])
    async allowed() {
      ran.push('allowed');
      throw new Error('피드 처리 실패');
    }

    @AllowedRoom(['999'])
    async otherRoom() {
      ran.push('otherRoom');
    }

    @AllowedRoom(['100'])
    async fine() {
      ran.push('fine');
    }
  }
  // AllowedRoom 만으로는 hasDecorators 가 없으므로 피드 메서드로 표시
  for (const name of ['allowed', 'otherRoom', 'fine'] as const) {
    const fn = (Feeds.prototype as any)[name];
    decoratorMetadata.set(fn, {
      ...decoratorMetadata.get(fn)!,
      hasDecorators: true,
    });
  }
  em.registerControllerMethods(new Feeds());

  await emitter.emitAsync('feed', [
    fakeContext({ name: '', message: plainMessage('그냥 글') }),
  ]);
  await new Promise((r) => setImmediate(r));

  const chat = calls.find((c) => c.level === 'chat')!;
  assert.equal(chat.args[1], '방');
  assert.equal(chat.args[2], 'System');
  assert.equal(chat.args[3], 'Unknown FeedType');
  assert.deepEqual(ran, ['allowed', 'fine'], '다른 방 전용 메서드는 건너뜀');
  assert.ok(
    messages('error').includes(
      'Error executing decorated method in FeedController'
    )
  );
  assert.equal(thrown.length, 1);
  assert.equal(thrown[0].event, 'feed');
  assert.equal(thrown[0].exception.message, '피드 처리 실패');
});

test('unknown / chat: 다른 방 전용 메서드는 실행하지 않는다', async () => {
  const { em, emitter } = setup();
  const ran: string[] = [];

  @UnknownController
  class Unknowns extends BaseController {
    @OnMessage
    @AllowedRoom(['1'])
    async onlyRoom1() {
      ran.push('unknown-1');
    }
    @OnMessage
    async everywhere() {
      ran.push('unknown-all');
    }
  }
  @ChatController
  class Chats extends BaseController {
    @OnMessage
    @AllowedRoom(['1'])
    async onlyRoom1() {
      ran.push('chat-1');
    }
    @OnMessage
    async everywhere() {
      ran.push('chat-all');
    }
  }
  em.registerControllerMethods(new Unknowns());
  em.registerControllerMethods(new Chats());

  await emitter.emitAsync('unknown', [fakeContext({ roomId: '2' })]);
  await emitter.emitAsync('chat', [fakeContext({ roomId: '2' })]);
  assert.deepEqual(ran.sort(), ['chat-all', 'unknown-all']);

  ran.length = 0;
  await emitter.emitAsync('unknown', [fakeContext({ roomId: '1' })]);
  await emitter.emitAsync('chat', [fakeContext({ roomId: '1' })]);
  assert.deepEqual(ran.sort(), [
    'chat-1',
    'chat-all',
    'unknown-1',
    'unknown-all',
  ]);
});

test('unknown / chat / error: 메서드 목록을 읽다 예외가 나도 이벤트 처리는 로그만 남기고 끝난다', async () => {
  const { em, emitter, messages } = setup();
  let broken = false;

  // 등록이 끝난 뒤에 접근하면 예외를 던지는 접근자를 가진 컨트롤러
  const read = () => {
    if (broken) throw new Error('접근자 오류');
    return undefined;
  };
  @UnknownController
  class Unknowns extends BaseController {
    get flaky() {
      return read();
    }
  }
  @ChatController
  class Chats extends BaseController {
    get flaky() {
      return read();
    }
  }
  @ErrorController
  class Errors extends BaseController {
    get flaky() {
      return read();
    }
  }
  em.registerControllerMethods(new Unknowns());
  em.registerControllerMethods(new Chats());
  em.registerControllerMethods(new Errors());

  broken = true;
  await emitter.emitAsync('unknown', [fakeContext()]);
  await emitter.emitAsync('chat', [fakeContext()]);
  await emitter.emitAsync('error', [{ event: 'x' }]);

  const errors = messages('error');
  assert.ok(errors.includes('Error in unknown handler'));
  assert.ok(errors.includes('Error in chat handler'));
  assert.ok(errors.includes('Error in error handler'));
});

test('reportError: error 이벤트를 보내다 예외가 나면 로그만 남긴다', async () => {
  class ThrowingEmitter extends EventEmitter {
    emit(event: string, args: any[] = []): void {
      if (event === 'error') throw new Error('emit 실패');
      super.emit(event, args);
    }
  }
  const { em, emitter, messages } = setup(
    new ThrowingEmitter({ parallelExecution: false })
  );

  @ChatController
  class Chats extends BaseController {
    @OnMessage
    async boom() {
      throw new Error('핸들러 실패');
    }
  }
  em.registerControllerMethods(new Chats());

  await emitter.emitAsync('chat', [fakeContext()]);
  const errors = messages('error');
  assert.ok(
    errors.includes('Error executing decorated method in ChatController')
  );
  assert.ok(errors.includes('Failed to emit error event'));
});

test('new_member / del_member: 이름이 비어 있으면 Unknown 으로 기록한다', async () => {
  const { em, emitter, calls } = setup();
  @NewMemberController
  class Joins extends BaseController {}
  @DeleteMemberController
  class Leaves extends BaseController {}
  em.registerControllerMethods(new Joins());
  em.registerControllerMethods(new Leaves());

  await emitter.emitAsync('new_member', [fakeContext({ name: '' })]);
  await emitter.emitAsync('del_member', [fakeContext({ name: '' })]);
  assert.deepEqual(
    calls
      .filter((c) => c.level === 'newMember' || c.level === 'delMember')
      .map((c) => [c.level, c.args[1]]),
    [
      ['newMember', 'Unknown'],
      ['delMember', 'Unknown'],
    ]
  );
});

test('reportError: error 이벤트에서 난 예외는 다시 error 로 보내지 않는다', () => {
  const { em, emitter } = setup();
  const seen: any[] = [];
  emitter.on('error', (ctx: any) => {
    seen.push(ctx);
  });
  (em as any).reportError('error', () => {}, new Error('x'), []);
  assert.equal(seen.length, 0);
  // 다른 이벤트의 예외는 Error 가 아니어도 Error 로 감싸 보냄
  (em as any).reportError('chat', () => {}, '문자열 오류', []);
  return new Promise<void>((resolve) =>
    setImmediate(() => {
      assert.equal(seen.length, 1);
      assert.equal(seen[0].exception.message, '문자열 오류');
      assert.equal(seen[0].exception.cause, '문자열 오류');
      resolve();
    })
  );
});
