/**
 * 컨트롤러·데코레이터가 문서에 적힌 대로 동작하는지 확인합니다.
 * 네트워크 요청은 하지 않습니다 (api.reply / api.query 는 가짜).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AllowedRoom,
  BaseController,
  AllowOwnMessage,
  BotCommand,
  ChatContext,
  HasParam,
  HasRole,
  HelpCommand,
  MessageController,
  MethodPrefix,
  OnMessage,
  OnNormalMessage,
  Prefix,
  Throttle,
} from '../dist';
import { createTestBot } from './helpers';

@MessageController
@Prefix('!')
class PingController extends BaseController {
  @BotCommand('핑', '봇 응답 확인')
  async ping(context: ChatContext) {
    await context.reply('퐁!');
  }

  @BotCommand(['에코', 'echo'], '받은 말을 그대로 돌려줌')
  @HasParam
  async echo(context: ChatContext) {
    await context.reply(`에코: ${context.message.param}`);
  }

  @MethodPrefix('/')
  @BotCommand('상태', '슬래시 명령')
  async status(context: ChatContext) {
    await context.reply('정상');
  }

  @BotCommand('제한', '1분에 1번')
  @Throttle(1, 60_000, async (context) => {
    await context.reply('잠시 후 다시 시도하세요');
  })
  async limited(context: ChatContext) {
    await context.reply('실행됨');
  }

  @BotCommand('관리', '방장 전용')
  @HasRole(['HOST'])
  async admin(context: ChatContext) {
    await context.reply('관리자 확인');
  }

  @AllowedRoom(['100'])
  @BotCommand('방제한', '100번 방에서만')
  async roomOnly(context: ChatContext) {
    await context.reply('허용된 방');
  }

  @HelpCommand('도움말')
  async help(_context: ChatContext) {}
}

@MessageController
class LogController extends BaseController {
  seen: string[] = [];
  normal: string[] = [];

  @OnMessage
  async log(context: ChatContext) {
    this.seen.push(String(context.message.msg));
  }

  @OnNormalMessage
  async onText(context: ChatContext) {
    this.normal.push(String(context.message.msg));
  }

  @AllowOwnMessage
  @OnMessage
  async audit(context: ChatContext) {
    if (context.isMine()) this.seen.push('own:' + context.message.msg);
  }
}

test('BotCommand + Prefix 로 명령어가 실행된다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!핑');
  assert.deepEqual(
    sent.map((s) => s.message),
    ['퐁!']
  );
  assert.equal(sent[0].roomId, '100');

  await push('핑'); // 접두사 없음 → 무시
  await push('!핑퐁'); // 명령어 뒤에 공백이 없음 → 무시
  assert.equal(sent.length, 1);
  bot.stop();
});

test('HasParam: 인자가 있을 때만 실행되고 param 에 나머지가 담긴다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!에코');
  assert.equal(sent.length, 0);
  await push('!echo 안녕 하세요');
  assert.deepEqual(
    sent.map((s) => s.message),
    ['에코: 안녕 하세요']
  );
  bot.stop();
});

test('MethodPrefix 가 클래스 Prefix 를 덮어쓴다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!상태');
  assert.equal(sent.length, 0);
  await push('/상태');
  assert.deepEqual(
    sent.map((s) => s.message),
    ['정상']
  );
  bot.stop();
});

test('Throttle: 제한을 넘기면 콜백만 실행된다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!제한', { userId: '301' });
  await push('!제한', { userId: '301' });
  assert.deepEqual(
    sent.map((s) => s.message),
    ['실행됨', '잠시 후 다시 시도하세요']
  );
  bot.stop();
});

test('HasRole: 권한 조회 결과가 맞으면 실행된다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!관리');
  assert.deepEqual(
    sent.map((s) => s.message),
    ['관리자 확인']
  );
  bot.stop();
});

test('AllowedRoom: 허용되지 않은 방에서는 실행되지 않는다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!방제한', { roomId: '999' });
  assert.equal(sent.length, 0);
  await push('!방제한', { roomId: '100' });
  assert.deepEqual(
    sent.map((s) => s.message),
    ['허용된 방']
  );
  bot.stop();
});

test('HelpCommand: 등록된 명령어 목록으로 도움말을 만든다', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new PingController());

  await push('!도움말');
  assert.equal(sent.length, 1);
  const text = sent[0].message;
  assert.match(text, /TestBot 도움말/);
  assert.match(text, /!핑/);
  assert.match(text, /\/상태/);
  bot.stop();
});

test('OnMessage / OnNormalMessage 는 모든 메시지에 실행된다', async () => {
  const { bot, push } = createTestBot();
  const controller = new LogController();
  bot.addController(controller);

  await push('아무 말');
  assert.deepEqual(controller.seen, ['아무 말']);
  assert.deepEqual(controller.normal, ['아무 말']);
  bot.stop();
});

test('봇 자신의 메시지는 기본적으로 무시하고 @AllowOwnMessage 만 받는다', async () => {
  const { bot, sent, push } = createTestBot();
  const ping = new PingController();
  const log = new LogController();
  bot.addControllers(ping, log);

  // 봇 ID 를 모르는 상태에서는 v.isMine 으로 판단함
  await (bot as any).messageProcessor.processIrisRequest({
    raw: {
      id: '1',
      chat_id: '100',
      user_id: '1',
      type: 1,
      message: '!핑',
      attachment: '',
      v: JSON.stringify({ origin: 'MSG', isMine: true }),
    },
    room: 'Test Room',
    sender: 'TestBot',
  });
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(sent.length, 0);
  assert.deepEqual(log.seen, ['own:!핑']);
  bot.stop();
});

test('bot.on 으로 이벤트 핸들러를 직접 등록할 수 있다', async () => {
  const { bot, push } = createTestBot();
  const events: string[] = [];
  bot.on('chat', () => {
    events.push('chat');
  });
  bot.on('message', () => {
    events.push('message');
  });
  bot.on('new_member', () => {
    events.push('new_member');
  });

  await push('hello');
  await push('', { origin: 'NEWMEM', type: 0 });
  assert.deepEqual(events.sort(), ['chat', 'chat', 'message', 'new_member']);
  bot.stop();
});

test('핸들러에서 던진 예외는 error 이벤트로 전달된다', async () => {
  const { bot, push } = createTestBot();
  const errors: string[] = [];
  bot.on('message', () => {
    throw new Error('boom');
  });
  bot.on('error', (errorContext) => {
    errors.push(`${errorContext.event}:${errorContext.exception.message}`);
  });

  await push('hello');
  assert.deepEqual(errors, ['message:boom']);
  bot.stop();
});
