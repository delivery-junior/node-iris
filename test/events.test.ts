/**
 * 이벤트 종류(origin)별 컨트롤러 전달: 입장·퇴장·피드·알 수 없음·전체 채팅·오류.
 * 방 제한, 봇 자신의 메시지, 예외 전달을 확인합니다. 네트워크 요청은 하지 않습니다 (api 는 가짜).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AllowedRoom,
  AllowOwnMessage,
  BaseController,
  Bot,
  BotOptions,
  ChatContext,
  ChatController,
  DeleteMemberController,
  ErrorContext,
  ErrorController,
  FeedController,
  MessageController,
  NewMemberController,
  OnDeleteMessageFeed,
  OnFeedMessage,
  OnInviteUserFeed,
  OnMessage,
  UnknownController,
} from '../dist';

let nextLogId = 5000;

function createBot(options: BotOptions = {}) {
  const bot = new Bot('EventBot', '127.0.0.1:3000', {
    logLevel: 'error',
    useMessageQueue: false,
    autoRegisterControllers: false,
    ...options,
  });
  const api: any = bot.api;
  api.reply = async () => ({ success: true });
  api.resolveUserName = async () => '이름';
  (bot as any).messageProcessor.setBotId('999');

  const push = async (
    message: string,
    extra: {
      origin?: string;
      type?: number;
      roomId?: string;
      userId?: string;
      isMine?: boolean;
      raw?: any;
    } = {}
  ) => {
    const raw = extra.raw ?? {
      id: String(nextLogId++),
      chat_id: extra.roomId ?? '100',
      user_id: extra.userId ?? '200',
      type: extra.type ?? 1,
      message,
      attachment: '',
      v: JSON.stringify({
        origin: extra.origin ?? 'MSG',
        ...(extra.isMine ? { isMine: true } : {}),
      }),
    };
    await (bot as any).messageProcessor.processIrisRequest({
      raw,
      room: 'Room',
      sender: 'Tester',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  return { bot, push };
}

const inviteFeed = JSON.stringify({
  feedType: 1,
  inviter: { userId: '1', nickName: '초대자' },
  members: [{ userId: '2', nickName: '새 멤버' }],
});
const deleteFeed = JSON.stringify({ feedType: 14, logId: '77', hidden: true });

@NewMemberController
class Welcome extends BaseController {
  seen: string[] = [];

  @OnMessage
  async greet(context: ChatContext) {
    this.seen.push(`welcome:${context.room.getIdAsString()}`);
  }

  @AllowedRoom(['100'])
  @OnMessage
  async onlyRoom100(context: ChatContext) {
    this.seen.push(`room100:${context.room.getIdAsString()}`);
  }

  plainMethodIsNotAHandler() {
    this.seen.push('plain');
  }
}

@AllowedRoom(['100'])
@DeleteMemberController
class Farewell extends BaseController {
  seen: string[] = [];

  @OnMessage
  async bye(context: ChatContext) {
    this.seen.push(`bye:${context.room.getIdAsString()}`);
  }
}

@FeedController
class Feeds extends BaseController {
  seen: string[] = [];

  @OnInviteUserFeed
  async invited(context: ChatContext) {
    this.seen.push(`invite:${context.message.v?.origin}`);
  }

  @OnDeleteMessageFeed
  async deleted(_context: ChatContext) {
    this.seen.push('delete');
  }

  @OnFeedMessage
  async anyFeed(_context: ChatContext) {
    this.seen.push('feed');
  }

  @AllowedRoom(['999'])
  @OnMessage
  async otherRoomOnly(_context: ChatContext) {
    this.seen.push('blocked?');
  }
}

@UnknownController
class Unknowns extends BaseController {
  seen: string[] = [];

  @OnMessage
  async unknown(context: ChatContext) {
    this.seen.push(String(context.message.v?.origin));
  }
}

@ChatController
class Everything extends BaseController {
  seen: string[] = [];

  @OnMessage
  async all(context: ChatContext) {
    this.seen.push(`all:${context.message.v?.origin}`);
  }

  @AllowOwnMessage
  @OnMessage
  async own(context: ChatContext) {
    if (context.isMine()) this.seen.push('own');
  }
}

test('입장(NEWMEM)·퇴장(DELMEM) 이벤트는 해당 컨트롤러의 데코레이터 메서드만 실행하고, 방 제한을 따른다', async () => {
  const { bot, push } = createBot();
  const welcome = new Welcome();
  const farewell = new Farewell();
  bot.addControllers(welcome, farewell);

  await push('', { origin: 'NEWMEM', type: 0, roomId: '100' });
  await push('', { origin: 'NEWMEM', type: 0, roomId: '101' });
  await push('', { origin: 'DELMEM', type: 0, roomId: '100' });
  await push('', { origin: 'DELMEM', type: 0, roomId: '101' }); // 클래스 단위 방 제한

  assert.deepEqual(welcome.seen.sort(), [
    'room100:100',
    'welcome:100',
    'welcome:101',
  ]);
  assert.deepEqual(farewell.seen, ['bye:100']);
  bot.stop();
});

test('피드 이벤트: 피드 데코레이터 메서드는 한 이벤트에 한 번만 실행되고 피드 종류를 가린다', async () => {
  const { bot, push } = createBot();
  const feeds = new Feeds();
  bot.addController(feeds);

  for (const origin of ['FEED', 'SYNCDLMSG', 'JOINLINK', 'KICKED']) {
    await push(inviteFeed, { origin, type: 0 });
  }
  await push(deleteFeed, { origin: 'SYNCDLMSG', type: 0 });

  assert.deepEqual(feeds.seen, [
    'invite:FEED',
    'feed',
    'invite:SYNCDLMSG',
    'feed',
    'invite:JOINLINK',
    'feed',
    'invite:KICKED',
    'feed',
    'delete',
    'feed',
  ]);
  bot.stop();
});

test('알 수 없는 origin 은 unknown 이벤트로, 모든 채팅은 chat 이벤트로 간다', async () => {
  const { bot, push } = createBot();
  const unknowns = new Unknowns();
  const everything = new Everything();
  bot.addControllers(unknowns, everything);

  await push('x', { origin: 'SOMETHING_NEW' });
  await push('y', { origin: 'MSG' });
  await push(inviteFeed, { origin: 'FEED', type: 0 });

  assert.deepEqual(unknowns.seen, ['SOMETHING_NEW']);
  assert.deepEqual(everything.seen, [
    'all:SOMETHING_NEW',
    'all:MSG',
    'all:FEED',
  ]);
  bot.stop();
});

test('ChatController: 봇 자신의 메시지는 @AllowOwnMessage 메서드만 받는다 (ignoreOwnMessages:false 면 모두)', async () => {
  const strict = createBot();
  const a = new Everything();
  strict.bot.addController(a);
  await strict.push('me', { userId: '999' }); // 봇 ID 와 같음
  await strict.push('me too', { isMine: true }); // Iris 가 준 표시
  assert.deepEqual(a.seen, ['own', 'own']);
  strict.bot.stop();

  const loose = createBot({ ignoreOwnMessages: false });
  const b = new Everything();
  loose.bot.addController(b);
  await loose.push('me', { userId: '999' });
  assert.deepEqual(b.seen, ['all:MSG', 'own']);
  loose.bot.stop();
});

test('컨트롤러 종류마다 예외는 그 이벤트 이름으로 @ErrorController 에 전달되고, 오류 처리기의 예외는 되풀이되지 않는다', async () => {
  const errors: string[] = [];

  @ErrorController
  class Errors extends BaseController {
    @OnMessage
    async record(error: ErrorContext) {
      errors.push(`${error.event}:${error.exception.message}`);
    }

    @OnMessage
    async explode(_error: ErrorContext) {
      throw new Error('error handler failed');
    }
  }

  @NewMemberController
  class BadWelcome extends BaseController {
    @OnMessage
    async fail() {
      throw new Error('welcome');
    }
  }

  @DeleteMemberController
  class BadFarewell extends BaseController {
    @OnMessage
    async fail() {
      throw 'farewell'; // Error 가 아닌 값도 Error 로 감싸서 전달
    }
  }

  @FeedController
  class BadFeed extends BaseController {
    @OnInviteUserFeed
    async fail() {
      throw new Error('feed');
    }
  }

  @UnknownController
  class BadUnknown extends BaseController {
    @OnMessage
    async fail() {
      throw new Error('unknown');
    }
  }

  @ChatController
  class BadChat extends BaseController {
    @OnMessage
    async fail() {
      throw new Error('chat');
    }
  }

  const { bot, push } = createBot();
  bot.addControllers(
    new Errors(),
    new BadWelcome(),
    new BadFarewell(),
    new BadFeed(),
    new BadUnknown(),
    new BadChat()
  );

  await push('', { origin: 'NEWMEM', type: 0 });
  await push('', { origin: 'DELMEM', type: 0 });
  await push(inviteFeed, { origin: 'FEED', type: 0 });
  await push('?', { origin: 'MYSTERY' });

  assert.deepEqual(errors.sort(), [
    'chat:chat',
    'chat:chat',
    'chat:chat',
    'chat:chat',
    'del_member:farewell',
    'feed:feed',
    'new_member:welcome',
    'unknown:unknown',
  ]);
  bot.stop();
});

test('메시지 컨트롤러는 사진·이모티콘·답장·파일 등 모든 메시지 타입을 OnMessage 로 받는다', async () => {
  @MessageController
  class AllTypes extends BaseController {
    types: number[] = [];

    @OnMessage
    async log(context: ChatContext) {
      this.types.push(context.message.type);
    }
  }

  const { bot, push } = createBot();
  const c = new AllTypes();
  bot.addController(c);
  const types = [2, 3, 5, 6, 12, 16, 17, 18, 20, 25, 26, 27, 71, 98];
  for (const type of types) await push('', { type });
  await push('첫 줄\n둘째 줄');
  await push('   '); // 빈 텍스트
  await push(inviteFeed, { type: 0 }); // origin 이 MSG 인 피드
  assert.deepEqual(c.types, [...types, 1, 1, 0]);
  bot.stop();
});

test('채팅 이벤트가 아닌 프레임(raw 없음, chat_id/user_id 없음)은 무시한다', async () => {
  const { bot, push } = createBot();
  const everything = new Everything();
  bot.addController(everything);
  const processor = (bot as any).messageProcessor;
  await processor.processIrisRequest(null);
  await processor.processIrisRequest({ room: 'r', sender: 's' });
  await processor.processIrisRequest({ raw: 'text' });
  await push('', { raw: { id: '1', message: 'no ids', type: 1 } });
  await push('', {
    raw: { id: '1', chat_id: '1', message: 'no user', type: 1 },
  });
  assert.deepEqual(everything.seen, []);
  bot.stop();
});

test('컨트롤러 데코레이터가 없으면 클래스 이름으로 이벤트 종류를 짐작하고, 짐작할 수 없으면 등록하지 않는다', async () => {
  class LegacyMessageHandler extends BaseController {
    seen = 0;
    @OnMessage
    async any() {
      this.seen++;
    }
  }
  class LegacyNewMemberHandler extends BaseController {
    seen = 0;
    @OnMessage
    async any() {
      this.seen++;
    }
  }
  class Mystery extends BaseController {
    seen = 0;
    @OnMessage
    async any() {
      this.seen++;
    }
  }

  const { bot, push } = createBot();
  const legacy = new LegacyMessageHandler();
  const legacyJoin = new LegacyNewMemberHandler();
  const mystery = new Mystery();
  bot.addControllers(legacy, legacyJoin, mystery);
  await push('hi');
  await push('', { origin: 'NEWMEM', type: 0 });
  assert.equal(legacy.seen, 1);
  assert.equal(legacyJoin.seen, 1);
  assert.equal(mystery.seen, 0);
  bot.stop();
});

test('autoRegisterControllers(기본값)는 데코레이터로 표시한 컨트롤러를 모두 만들어 등록한다', async () => {
  let created = 0;

  @MessageController
  class AutoRegistered extends BaseController {
    constructor() {
      super();
      created++;
    }
  }

  const bot = new Bot('AutoBot', '127.0.0.1:3000', {
    logLevel: 'error',
    useMessageQueue: false,
  });
  assert.equal(created, 1);
  assert.ok(AutoRegistered);
  bot.stop();
});
