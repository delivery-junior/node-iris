/**
 * 데코레이터 세부 동작: 메시지 종류별 데코레이터가 맞는 판별 함수를 쓰는지,
 * @AllowOwnMessage 판단, 디버그 로거 기본값, 도움말의 기본 봇 이름·사용자 정의 권한·빈 목록.
 * 네트워크 요청은 하지 않습니다. (모든 ID·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AllowOwnMessage,
  Bot,
  BotCommand,
  HasRole,
  HelpCommand,
  OnAdminDeleteMessageFeed,
  OnAudioMessage,
  OnDeleteMessageFeed,
  OnDemoteManagerFeed,
  OnEmoticonMessage,
  OnFeedMessage,
  OnFileMessage,
  OnHandOverHostFeed,
  OnHideMessageFeed,
  OnImageMessage,
  OnInviteUserFeed,
  OnLeaveUserFeed,
  OnMapMessage,
  OnMultiPhotoMessage,
  OnNewMultiPhotoMessage,
  OnNormalMessage,
  OnOpenChatJoinUserFeed,
  OnOpenChatKickedUserFeed,
  OnPhotoMessage,
  OnProfileMessage,
  OnPromoteManagerFeed,
  OnReplyMessage,
  OnVideoMessage,
  getRegisteredCommands,
} from '../dist';
import {
  allowsOwnMessage,
  debugDecoratorMetadata,
  decoratorMetadata,
  getGlobalDebugLogger,
  setGlobalDebugLogger,
} from '../dist/decorators';
import { Logger } from '../dist/utils/logger';

test('getGlobalDebugLogger: 설정하지 않았으면 debug 레벨 Logger 를 하나 만들어 계속 쓴다', () => {
  const first = getGlobalDebugLogger();
  assert.ok(first instanceof Logger);
  assert.equal(getGlobalDebugLogger(), first);
  // 이후 테스트에서는 디버그 로그를 끔
  setGlobalDebugLogger(new Logger('DecoratorMetadata', { logLevel: 'error' }));
});

test('debugDecoratorMetadata: 클래스 자체에 붙은 메타데이터도 기록한다', () => {
  const lines: any[][] = [];
  const logger: any = { debug: (...args: any[]) => lines.push(args) };
  setGlobalDebugLogger(logger);
  try {
    class Tagged {
      run() {}
    }
    decoratorMetadata.set(Tagged, { commands: [], hasDecorators: true });
    debugDecoratorMetadata(new Tagged());
    assert.ok(
      lines.some(
        (l) => l[0] === 'Controller metadata:' && l[1].hasDecorators === true
      )
    );
  } finally {
    setGlobalDebugLogger(
      new Logger('DecoratorMetadata', { logLevel: 'error' })
    );
  }
});

test('메시지 종류 데코레이터: 각자 맞는 판별 함수가 참일 때만 메서드를 실행한다', async () => {
  const cases: Array<[string, any, string[]]> = [
    ['OnNormalMessage', OnNormalMessage, ['isNormalMessage']],
    ['OnPhotoMessage', OnPhotoMessage, ['isPhotoMessage']],
    ['OnVideoMessage', OnVideoMessage, ['isVideoMessage']],
    ['OnAudioMessage', OnAudioMessage, ['isAudioMessage']],
    ['OnEmoticonMessage', OnEmoticonMessage, ['isEmoticonMessage']],
    ['OnMapMessage', OnMapMessage, ['isMapMessage']],
    ['OnProfileMessage', OnProfileMessage, ['isProfileMessage']],
    ['OnFileMessage', OnFileMessage, ['isFileMessage']],
    ['OnReplyMessage', OnReplyMessage, ['isReplyMessage']],
    ['OnMultiPhotoMessage', OnMultiPhotoMessage, ['isMultiPhotoMessage']],
    [
      'OnNewMultiPhotoMessage',
      OnNewMultiPhotoMessage,
      ['isNewMultiPhotoMessage'],
    ],
    ['OnImageMessage', OnImageMessage, ['isImageMessage']],
    ['OnFeedMessage', OnFeedMessage, ['isFeedMessage']],
    ['OnInviteUserFeed', OnInviteUserFeed, ['isInviteUserFeed']],
    ['OnLeaveUserFeed', OnLeaveUserFeed, ['isLeaveUserFeed']],
    [
      'OnOpenChatJoinUserFeed',
      OnOpenChatJoinUserFeed,
      ['isOpenChatJoinUserFeed'],
    ],
    [
      'OnOpenChatKickedUserFeed',
      OnOpenChatKickedUserFeed,
      ['isOpenChatKickedUserFeed'],
    ],
    [
      'OnPromoteManagerFeed',
      OnPromoteManagerFeed,
      ['isOpenChatPromoteManagerFeed'],
    ],
    [
      'OnDemoteManagerFeed',
      OnDemoteManagerFeed,
      ['isOpenChatDemoteManagerFeed'],
    ],
    ['OnDeleteMessageFeed', OnDeleteMessageFeed, ['isDeleteMessageFeed']],
    ['OnHandOverHostFeed', OnHandOverHostFeed, ['isOpenChatHandOverHostFeed']],
    [
      'OnAdminDeleteMessageFeed',
      OnAdminDeleteMessageFeed,
      ['isOpenChatAdminDeleteMessageFeed'],
    ],
    // 가림 피드는 두 형태 중 하나면 실행
    [
      'OnHideMessageFeed',
      OnHideMessageFeed,
      ['isOpenChatHideMessageFeed', 'isOpenChatAdminDeleteMessageFeed'],
    ],
  ];

  const allPredicates = [...new Set(cases.flatMap(([, , p]) => p))];
  /** truthy 에 든 판별 함수만 참인 메시지 */
  const contextWith = (truthy: string[]) => {
    const message: any = {};
    for (const p of allPredicates) message[p] = () => truthy.includes(p);
    return { message } as any;
  };

  for (const [name, decorator, predicates] of cases) {
    const calls: any[] = [];
    const descriptor: PropertyDescriptor = {
      value: async function (this: any, context: any) {
        calls.push(context);
        return 'ran';
      },
    };
    const target = {};
    decorator(target, 'handler', descriptor);
    const wrapped = descriptor.value as (c: any) => Promise<unknown>;

    assert.equal(await wrapped.call(target, contextWith([])), undefined, name);
    assert.equal(calls.length, 0, `${name}: 조건이 거짓이면 실행하지 않음`);
    for (const p of predicates) {
      assert.equal(
        await wrapped.call(target, contextWith([p])),
        'ran',
        `${name}/${p}`
      );
    }
    assert.equal(calls.length, predicates.length, name);
    assert.equal(decoratorMetadata.get(wrapped)?.isMessageHandler, true);
  }
});

test('allowsOwnMessage: 컨트롤러 없음·클래스 전체 허용·메서드 이름·메서드 함수로 판단한다', () => {
  assert.equal(
    allowsOwnMessage(undefined, () => {}),
    false
  );

  @AllowOwnMessage
  class AllOwn {
    a() {}
  }
  const allOwn = new AllOwn();
  assert.equal(allowsOwnMessage(allOwn, allOwn.a), true);

  class Some {
    @AllowOwnMessage
    logged() {}
    @AllowOwnMessage
    alsoLogged() {}
    replies() {}
  }
  const some = new Some();
  // 한 클래스에 여러 번 붙이면 같은 목록에 이어서 기록
  assert.equal(allowsOwnMessage(some, some.logged), true);
  assert.equal(allowsOwnMessage(some, some.alsoLogged), true);
  assert.equal(allowsOwnMessage(some, some.replies), false);
  // 이름을 알려 주면 이름으로만 판단
  assert.equal(
    allowsOwnMessage(some, () => {}, 'logged'),
    true
  );
  assert.equal(allowsOwnMessage(some, some.logged, 'replies'), false);

  class Child extends Some {
    @AllowOwnMessage
    childOnly() {}
  }
  const child = new Child();
  // 하위 클래스는 부모 목록을 이어받되 부모 목록은 바꾸지 않음
  assert.equal(allowsOwnMessage(child, child.logged), true);
  assert.equal(allowsOwnMessage(child, child.childOnly), true);
  assert.equal(
    allowsOwnMessage(some, () => {}, 'childOnly'),
    false
  );

  class None {
    x() {}
  }
  assert.equal(allowsOwnMessage(new None(), None.prototype.x), false);
});

function helpContext(role: string | null) {
  const replies: string[] = [];
  const context: any = {
    replies,
    sender: {
      getType: async () => role,
      getIdAsString: () => '1',
    },
    reply: async (text: string) => {
      replies.push(text);
    },
  };
  return context;
}

test('HelpCommand: Bot 이 없으면 "봇" 이름을 쓰고, 알 수 없는 권한 이름은 그대로 보여 준다', async () => {
  class Ctl {
    @BotCommand('!봇전용', '봇 계정만')
    @HasRole(['BOT'] as any)
    async botOnly() {}

    @HelpCommand('!도움')
    async help(_c: any) {}
  }
  const ctl = new Ctl();
  const context = helpContext('BOT');
  await ctl.help(context);
  const text: string = context.replies[0];
  assert.match(text, /^봇 도움말/);
  assert.match(text, /!봇전용\n ⌊ 봇 계정만 \[BOT 전용\]/);
});

test('HelpCommand: 만든 Bot 의 이름을 쓰고, 그 Bot 을 멈추면 다시 "봇" 이름을 쓴다', async () => {
  class Ctl {
    @HelpCommand('!도움')
    async help(_c: any) {}
  }
  const ctl = new Ctl();
  // 연결은 run() 에서 시작하므로 만들기만 하면 네트워크 요청 없음
  const bot = new Bot('이름봇', 'http://127.0.0.1:9/', {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  const during = helpContext(null);
  await ctl.help(during);
  assert.match(during.replies[0], /^이름봇 도움말/);

  bot.stop();
  const after = helpContext(null);
  await ctl.help(after);
  assert.match(after.replies[0], /^봇 도움말/);
});

test('HelpCommand: 등록된 명령어가 없으면 그렇게 알려 준다', async () => {
  class Ctl {
    @HelpCommand('!도움')
    async help(_c: any) {}
  }
  const ctl = new Ctl();
  // 등록부를 비운 뒤(도움말 명령 자신도 없음) 실행
  getRegisteredCommands().clear();
  const context = helpContext(null);
  await ctl.help(context);
  assert.match(context.replies[0], /등록된 명령어가 없습니다\.$/);
});
