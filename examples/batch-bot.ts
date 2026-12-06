/**
 * 시작 작업(@Bootstrap), 주기 작업(@Schedule), 예약 메시지(@ScheduleMessage) 예제.
 *
 * 실행:
 *   IRIS_URL=127.0.0.1:3000 NOTICE_ROOM_ID=<방 ID> npx ts-node examples/batch-bot.ts
 */
import {
  BaseController,
  BatchController,
  BatchScheduler,
  Bootstrap,
  BootstrapController,
  Bot,
  BotCommand,
  ChatContext,
  HasParam,
  MessageController,
  Prefix,
  Schedule,
  ScheduleMessage,
  scheduleMessage,
} from '@delivery-junior/node-iris';

const NOTICE_ROOM_ID = process.env.NOTICE_ROOM_ID ?? '<room-id>';

@BootstrapController
class StartupController {
  // 숫자가 작을수록 먼저 실행됩니다
  @Bootstrap(0)
  async loadSettings() {
    console.log('설정 불러오기');
  }

  @Bootstrap(10)
  async greet() {
    const bot = Bot.requireInstance();
    await bot.api.reply(NOTICE_ROOM_ID, '봇이 시작되었습니다.');
  }
}

@BatchController
class DigestController {
  // 60초마다 실행. 그동안 모은 메시지(ChatContext)가 넘어옵니다 (없으면 빈 배열)
  @Schedule(60_000, 'digest')
  async digest(contexts: ChatContext[]) {
    if (contexts.length === 0) return;
    const rooms = new Set(contexts.map((c) => c.room.getIdAsString()));
    console.log(`최근 1분: 메시지 ${contexts.length}건, 방 ${rooms.size}곳`);
  }

  // 'reminder' 키로 예약된 메시지가 발송될 때 함께 호출됩니다
  @ScheduleMessage('reminder')
  async onReminder(message: { roomId: string; message: string }) {
    console.log(`예약 메시지 발송: ${message.roomId} ← ${message.message}`);
  }
}

@MessageController
@Prefix('!')
class ReminderCommands extends BaseController {
  // 메시지를 'digest' 스케줄에 모읍니다
  @BotCommand('기록', '다음 요약에 이 메시지를 포함')
  async collect(context: ChatContext) {
    BatchScheduler.getInstance().addContextToSchedule('digest', context);
  }

  // 사용법: !알림 10 물 마시기  → 10분 뒤 이 방에 메시지
  @BotCommand('알림', 'N분 뒤 알림 예약')
  @HasParam
  async remind(context: ChatContext) {
    const [minutesText, ...rest] = context.message.param!.split(' ');
    const minutes = Number(minutesText);
    if (!Number.isFinite(minutes) || minutes <= 0 || rest.length === 0) {
      await context.reply('사용법: !알림 <분> <내용>');
      return;
    }

    scheduleMessage(
      `reminder-${Date.now()}`,
      context.room.getIdAsString(),
      `알림: ${rest.join(' ')}`,
      Date.now() + minutes * 60_000,
      { key: 'reminder' }
    );
    await context.reply(`${minutes}분 뒤에 알려 드릴게요.`);
  }
}

const bot = new Bot('BatchBot', process.env.IRIS_URL ?? '127.0.0.1:3000', {
  autoRegisterControllers: false,
});

bot.registerControllers([StartupController, DigestController, ReminderCommands]);

bot.run().catch((error) => {
  console.error(error);
  process.exit(1);
});
