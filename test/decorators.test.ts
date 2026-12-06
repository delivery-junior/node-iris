/**
 * 데코레이터: 등록부·접두사·권한·스레드·방 제한·스케줄 메타데이터, 함수형 데코레이터.
 * 컨트롤러 메서드는 가짜 ChatContext 로 직접 부릅니다. 네트워크 요청은 하지 않습니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AllowedRoom,
  BaseController,
  BatchController,
  Bootstrap,
  BootstrapController,
  BotCommand,
  ChatController,
  clearAllThrottle,
  clearUserThrottle,
  Command,
  debugDecoratorMetadata,
  debugRoomRestrictions,
  decorators,
  DeleteMemberController,
  FeedController,
  getBatchControllers,
  getBootstrapControllers,
  getBootstrapMethods,
  getRegisteredCommands,
  getRegisteredControllers,
  getScheduleMessageMethods,
  getScheduleMethods,
  HasRole,
  HelpCommand,
  IsAdmin,
  IsReply,
  NewMemberController,
  Prefix,
  Schedule,
  ScheduleMessage,
  setBannedUsers,
  Throttle,
  UnknownController,
} from '../dist';
import {
  clearAllPrefixes,
  getControllerPrefix,
  getFullCommand,
  getGlobalDebugLogger,
  getMethodPrefix,
  isCommandMatch,
  scheduleMessage,
  setControllerPrefix,
  setGlobalDebugLogger,
  setMethodPrefix,
} from '../dist/decorators';
import { BatchScheduler } from '../dist/services/core/BatchScheduler';
import { Logger } from '../dist/utils/logger';
import { createTestBot } from './helpers';

/** 필요한 부분만 흉내 낸 ChatContext */
function ctx(
  opts: {
    role?: string | null;
    reply?: boolean;
    hasParam?: boolean;
    userId?: string;
    roomId?: string;
  } = {}
) {
  const replies: string[] = [];
  const context: any = {
    replies,
    sender: {
      getType: async () => opts.role ?? null,
      getIdAsString: () => opts.userId ?? '1',
    },
    room: { getIdAsString: () => opts.roomId ?? '10' },
    message: {
      hasParam: opts.hasParam ?? false,
      isReplyMessage: () => opts.reply ?? false,
    },
    reply: async (text: string) => {
      replies.push(text);
    },
  };
  return context;
}

test('컨트롤러 클래스 데코레이터는 이벤트별 등록부에 넣는다', () => {
  @NewMemberController
  class A {}
  @DeleteMemberController
  class B {}
  @FeedController
  class C {}
  @UnknownController
  class D {}
  @ChatController
  class E {}
  @BatchController
  class F {}
  @BootstrapController
  class G {}

  const reg = getRegisteredControllers();
  assert.ok(reg.get('new_member')!.includes(A));
  assert.ok(reg.get('del_member')!.includes(B));
  assert.ok(reg.get('feed')!.includes(C));
  assert.ok(reg.get('unknown')!.includes(D));
  assert.ok(reg.get('chat')!.includes(E));
  assert.ok(reg.get('batch')!.includes(F));
  assert.ok(reg.get('bootstrap')!.includes(G));
  assert.ok(getBatchControllers().get('batch')!.includes(F));
  assert.ok(getBootstrapControllers().get('bootstrap')!.includes(G));
});

test('Schedule / ScheduleMessage / Bootstrap 메타데이터를 컨트롤러에서 찾는다', () => {
  class Jobs {
    @Schedule(5000)
    every() {
      return 'every';
    }
    @Schedule('0 9 * * *', 'morning')
    cron() {
      return 'cron';
    }
    @ScheduleMessage('reminder')
    remind() {
      return 'remind';
    }
    @Bootstrap(-1)
    init() {
      return 'init';
    }
    plain() {}
  }
  const jobs = new Jobs();
  const schedules = getScheduleMethods(jobs);
  assert.deepEqual(
    schedules.map(({ scheduleId, interval, cronExpression }) => ({
      scheduleId,
      interval,
      cronExpression,
    })),
    [
      { scheduleId: 'Jobs.every', interval: 5000, cronExpression: undefined },
      {
        scheduleId: 'morning',
        interval: undefined,
        cronExpression: '0 9 * * *',
      },
    ]
  );
  assert.equal(schedules[0].method(), 'every');
  const messages = getScheduleMessageMethods(jobs);
  assert.deepEqual(
    messages.map((m) => m.key),
    ['reminder']
  );
  assert.equal(messages[0].method(), 'remind');
  const boots = getBootstrapMethods(jobs);
  assert.deepEqual(
    boots.map((b) => b.priority),
    [-1]
  );
  assert.equal(boots[0].method(), 'init');
});

test('scheduleMessage 함수는 BatchScheduler 에 예약 메시지를 넣는다', () => {
  const scheduler = BatchScheduler.getInstance();
  const at = Date.now() + 60_000;
  scheduleMessage('예약1', '10', '안녕', at, { k: 1 });
  const found = scheduler.getScheduledMessageStatus('예약1')!;
  assert.equal(found.message, '안녕');
  assert.equal(found.roomId, '10');
  assert.equal(found.scheduledTime, at);
  scheduler.stop();
});

test('접두사: 메서드 접두사가 클래스 접두사보다 우선, 지우면 접두사 없음', () => {
  class P {
    m() {}
  }
  const fn = P.prototype.m;
  setControllerPrefix(P, '!');
  assert.equal(getControllerPrefix(P), '!');
  assert.equal(getFullCommand(P, fn, '핑'), '!핑');
  setMethodPrefix(fn, '/');
  assert.equal(getMethodPrefix(fn), '/');
  assert.equal(getFullCommand(P, fn, '핑'), '/핑');
  clearAllPrefixes();
  assert.equal(getFullCommand(P, fn, '핑'), '핑');
  assert.equal(isCommandMatch(123 as any, '핑'), false);
  assert.equal(isCommandMatch('핑 a', '핑'), true);
});

test('IsReply / IsAdmin / 함수형 데코레이터는 조건이 맞을 때만 실행한다', async () => {
  class Ctl {
    calls: string[] = [];
    @IsReply
    async onReply(_c: any) {
      this.calls.push('reply');
    }
    @IsAdmin
    async onAdmin(_c: any) {
      this.calls.push('admin');
    }
  }
  const c = new Ctl();
  await c.onReply(ctx({ reply: false }));
  await c.onReply(ctx({ reply: true }));
  await c.onAdmin(ctx({ role: 'NORMAL' }));
  await c.onAdmin(ctx({ role: 'HOST' }));
  await c.onAdmin(ctx({ role: 'MANAGER' }));
  assert.deepEqual(c.calls, ['reply', 'admin', 'admin']);

  const ran: string[] = [];
  const h = (name: string) => async () => {
    ran.push(name);
  };
  await decorators.hasParam(h('p'))(ctx({ hasParam: false }));
  await decorators.hasParam(h('p'))(ctx({ hasParam: true }));
  await decorators.isReply(h('r'))(ctx());
  await decorators.isReply(h('r'))(ctx({ reply: true }));
  await decorators.isAdmin(h('a'))(ctx({ role: 'BOT' }));
  await decorators.isAdmin(h('a'))(ctx({ role: 'HOST' }));
  setBannedUsers(['9']);
  await decorators.isNotBanned(h('b'))(ctx({ userId: '9' }));
  await decorators.isNotBanned(h('b'))(ctx({ userId: '8' }));
  setBannedUsers([]);
  assert.deepEqual(ran, ['p', 'r', 'a', 'b']);
});

test('HasRole: 검증 함수·레이블·콜백 조합', async () => {
  const denied: Array<[string[] | undefined, string | null]> = [];
  class Ctl {
    calls: string[] = [];
    @HasRole(['HOST'], async (_c, roles, role) => {
      denied.push([roles, role]);
    })
    async host(_c: any) {
      this.calls.push('host');
    }
    @HasRole(
      async (c: any) => c.sender.getIdAsString() === '42',
      '특별 회원',
      async (_c, roles, role) => {
        denied.push([roles, role]);
      }
    )
    async custom(_c: any) {
      this.calls.push('custom');
    }
    @HasRole(() => false)
    async never(_c: any) {
      this.calls.push('never');
    }
  }
  const c = new Ctl();
  await c.host(ctx({ role: 'NORMAL' }));
  await c.host(ctx({ role: 'HOST' }));
  await c.custom(ctx({ userId: '1', role: 'HOST' }));
  await c.custom(ctx({ userId: '42' }));
  await c.never(ctx({ role: 'HOST' }));
  assert.deepEqual(c.calls, ['host', 'custom']);
  assert.deepEqual(denied, [
    [['HOST'], 'NORMAL'],
    [undefined, 'HOST'],
  ]);
  assert.equal((c.custom as any).__roleLabel, '특별 회원');
});

test('HelpCommand: 권한이 없는 명령은 빼고, 권한 레이블을 붙인다', async () => {
  @Prefix('?')
  class HelpCtl extends BaseController {
    @BotCommand('공개', '누구나')
    async open() {}
    @BotCommand(['관리', 'admin'], {
      description: '방장·부방장',
      category: '관리',
    })
    @HasRole(['HOST', 'MANAGER'])
    async manage() {}
    @BotCommand('특별', '특정 사용자')
    @HasRole(async (c: any) => c.sender.getIdAsString() === '42', 'VIP')
    async vip() {}
    @BotCommand('설명없음')
    async noDesc() {}
    @HelpCommand(['도움', 'help'])
    async help(_c: any) {}
  }
  const { bot } = createTestBot();
  const ctl = new HelpCtl();
  assert.equal(getRegisteredCommands().get('관리').category, '관리');

  const normal = ctx({ role: 'NORMAL', userId: '1' });
  await ctl.help(normal);
  const text = normal.replies[0];
  assert.match(text, /^TestBot 도움말/);
  assert.match(text, /\?공개\n ⌊ 누구나/);
  assert.match(text, /\?설명없음\n ⌊ 설명 없음/);
  assert.doesNotMatch(text, /관리/);
  assert.doesNotMatch(text, /특별/);

  const host = ctx({ role: 'HOST', userId: '42' });
  await ctl.help(host);
  const text2 = host.replies[0];
  assert.match(
    text2,
    /\?admin \| \?관리\n ⌊ 방장·부방장 \[방장, 부방장 전용\]/
  );
  assert.match(text2, /\?특별\n ⌊ 특정 사용자 \[VIP 전용\]/);
  assert.match(text2, /\?도움 \| \?help|\?help \| \?도움/);
  assert.ok(!text2.endsWith('\n'));
  bot.stop();
});

test('Throttle: 콜백 없이 제한하고, clearUserThrottle / clearAllThrottle 로 풀린다', async () => {
  class Ctl {
    n = 0;
    @Throttle(1, 60_000)
    async run(_c: any) {
      this.n++;
    }
  }
  const c = new Ctl();
  const context = ctx({ userId: '5' });
  await c.run(context);
  await c.run(context);
  assert.equal(c.n, 1);
  clearUserThrottle('5');
  await c.run(context);
  assert.equal(c.n, 2);
  await c.run(context);
  assert.equal(c.n, 2);
  clearAllThrottle();
  await c.run(context);
  assert.equal(c.n, 3);
  // 다른 사용자는 따로 셈
  await c.run(ctx({ userId: '6' }));
  assert.equal(c.n, 4);
});

test('AllowedRoom: 클래스에 붙이면 메서드마다 방 목록이 기록되고, 메서드 단위 지정이 우선', () => {
  @AllowedRoom(['1', '2'])
  class Ctl {
    @AllowedRoom(['3'])
    own() {}
    shared() {}
    get value() {
      return 1;
    }
  }
  assert.deepEqual((Ctl as any).__allowedRooms, ['1', '2']);
  assert.deepEqual((Ctl.prototype.own as any).__allowedRooms, ['3']);
  assert.deepEqual((Ctl.prototype.shared as any).__allowedRooms, ['1', '2']);
  assert.deepEqual(
    (Ctl.prototype.shared as any).__decoratorMetadata.allowedRooms,
    ['1', '2']
  );
});

test('Command 와 디버그 도우미는 메타데이터를 기록·출력한다', () => {
  class Ctl {
    @Command
    handle() {}
    @AllowedRoom(['7'])
    @BotCommand('디버그')
    dbg() {}
  }
  const lines: string[] = [];
  const logger = new Logger('test', { logLevel: 'error' });
  (logger as any).debug = (msg: string) => lines.push(msg);
  setGlobalDebugLogger(logger);
  assert.equal(getGlobalDebugLogger(), logger);
  debugDecoratorMetadata(new Ctl());
  assert.ok(lines.some((l) => l.includes('Method handle metadata')));
  assert.ok(lines.some((l) => l.includes('Method dbg metadata')));

  const original = console.log;
  const out: unknown[][] = [];
  console.log = (...args: unknown[]) => out.push(args);
  try {
    const ctor: any = function () {};
    ctor.__allowedRooms = ['8'];
    debugRoomRestrictions(Ctl.prototype.dbg, ctor);
  } finally {
    console.log = original;
  }
  assert.deepEqual(
    out.find((a) => a[0] === 'Method-level restrictions:'),
    ['Method-level restrictions:', ['7']]
  );
  assert.deepEqual(
    out.find((a) => a[0] === 'Controller-level restrictions:'),
    ['Controller-level restrictions:', ['8']]
  );
});

test('BaseController.getDecoratedMethods: 생성자와 자기 자신을 빼고 this 에 묶인 메서드를 돌려준다', () => {
  class Ctl extends BaseController {
    name = 'ctl';
    a() {
      return this.name;
    }
    b() {}
  }
  const ctl = new Ctl({ link: true });
  assert.deepEqual((ctl as any).kakaoLink, { link: true });
  const methods = ctl.getDecoratedMethods();
  assert.deepEqual(
    methods.map((m) => m.methodName),
    ['a', 'b']
  );
  assert.equal(methods[0].method(), 'ctl');
});
