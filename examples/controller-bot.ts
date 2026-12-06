/**
 * 컨트롤러 + 데코레이터 방식 (권장).
 *
 * 실행:
 *   IRIS_URL=127.0.0.1:3000 npx ts-node examples/controller-bot.ts
 *
 * tsconfig.json 에 "experimentalDecorators": true 가 필요합니다.
 */
import {
  AllowOwnMessage,
  BaseController,
  Bot,
  BotCommand,
  ChatContext,
  FeedController,
  HasParam,
  HasRole,
  HelpCommand,
  IsReply,
  MessageController,
  NewMemberController,
  OnDeleteMessageFeed,
  OnImageMessage,
  OnMessage,
  Prefix,
  Throttle,
} from '@delivery-junior/node-iris';

@MessageController
@Prefix('!')
class CommandController extends BaseController {
  @BotCommand('핑', '봇이 살아 있는지 확인')
  async ping(context: ChatContext) {
    await context.reply('퐁!');
  }

  // 아래쪽 데코레이터(@HasParam)가 먼저 감싸고, 위쪽 @BotCommand 가 등록합니다
  @BotCommand(['에코', 'echo'], '받은 말을 그대로 돌려줌')
  @HasParam
  async echo(context: ChatContext) {
    await context.reply(context.message.param!);
  }

  @BotCommand('공지', '방장·부방장 전용 공지')
  @HasRole(['HOST', 'MANAGER'], async (context) => {
    await context.reply('방장·부방장만 쓸 수 있어요.');
  })
  @HasParam
  async notice(context: ChatContext) {
    await context.reply(`[공지] ${context.message.param}`);
  }

  @BotCommand('원문', '답장한 메시지의 원문 보기')
  @IsReply
  async source(context: ChatContext) {
    const source = await context.getSource();
    await context.reply(
      source ? `원문: ${String(source.message.msg)}` : '원문을 찾지 못했어요.'
    );
  }

  @BotCommand('고양이', '고양이 사진 (1분에 3번)')
  @Throttle(3, 60_000, async (context, _max, _window, msUntilNext) => {
    await context.reply(`${Math.ceil(msUntilNext / 1000)}초 뒤에 다시 시도하세요.`);
  })
  async cat(context: ChatContext) {
    // 주소의 이미지를 내려받아 보냄 (예시 주소)
    await context.replyImageUrl('https://example.com/cat.jpg');
  }

  // 등록된 명령어로 도움말을 자동 생성
  @HelpCommand(['도움말', 'help'])
  async help(_context: ChatContext) {}
}

@MessageController
class LoggingController extends BaseController {
  // 명령어와 관계없이 모든 메시지에 실행 (봇 자신의 메시지 포함)
  @AllowOwnMessage
  @OnMessage
  async log(context: ChatContext) {
    const name = await context.sender.getName();
    console.log(`[${context.room.name}] ${name}: ${String(context.message.msg)}`);
  }

  @OnImageMessage
  async onImage(context: ChatContext) {
    const images = await context.message.image?.getImg();
    console.log(`이미지 ${images?.length ?? 0}장 수신`);
  }
}

@NewMemberController
class WelcomeController extends BaseController {
  @OnMessage
  async welcome(context: ChatContext) {
    const name = await context.sender.getName();
    await context.reply(`${name ?? '새 멤버'}님, 환영합니다!`);
  }
}

@FeedController
class FeedLogController extends BaseController {
  @OnDeleteMessageFeed
  async onDelete(context: ChatContext) {
    console.log(`${context.room.name} 방에서 메시지가 삭제됨`);
  }
}

const bot = new Bot('ControllerBot', process.env.IRIS_URL ?? '127.0.0.1:3000', {
  // 자동 등록을 끄고 사용할 컨트롤러를 직접 고릅니다
  autoRegisterControllers: false,
});

bot.registerControllers([
  CommandController,
  LoggingController,
  WelcomeController,
  FeedLogController,
]);

bot.run().catch((error) => {
  console.error(error);
  process.exit(1);
});
