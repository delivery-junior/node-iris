/**
 * 여러 Iris(여러 기기)에 동시에 연결하는 봇 + 메시지 큐 설정 예제.
 *
 * 실행:
 *   IRIS_URL=127.0.0.1:3000 IRIS_URL_2=127.0.0.1:3001 npx ts-node examples/multi-connection-bot.ts
 */
import {
  BaseController,
  Bot,
  BotCommand,
  ChatContext,
  MessageController,
  Prefix,
} from '@delivery-junior/node-iris';

const IRIS_URL = process.env.IRIS_URL ?? '127.0.0.1:3000';
const IRIS_URL_2 = process.env.IRIS_URL_2; // 선택: 두 번째 Iris

@MessageController
@Prefix('!')
class StatsController extends BaseController {
  @BotCommand('통계', '연결·큐 상태')
  async stats(context: ChatContext) {
    const bot = Bot.requireInstance();
    const conn = bot.getConnectionStats(); // 다중 연결 모드가 아니면 null
    const queue = bot.getQueueStats(); // 메시지 큐를 끄면 null

    const lines = [`이 메시지가 온 연결: ${context.connectionId ?? '-'}`];
    if (conn) {
      lines.push(`연결 ${conn.connected}/${conn.total}, 받은 메시지 ${conn.totalMessages}`);
    }
    if (queue) {
      lines.push(
        `큐 대기 ${queue.queued}, 처리 중 ${queue.processing}, 실패 ${queue.failed}, 버림 ${queue.dropped}`
      );
    }
    // 답장은 메시지가 들어온 연결(Iris)로 나갑니다
    await context.reply(lines.join('\n'));
  }
}

const bot = new Bot('MultiBot', IRIS_URL, {
  multiConnection: !!IRIS_URL_2,
  connections: IRIS_URL_2 ? [{ id: 'second', url: IRIS_URL_2 }] : undefined,
  connectionOptions: {
    initialReconnectDelay: 1_000,
    maxReconnectDelay: 60_000,
    connectionTimeout: 15_000,
    healthCheckInterval: 30_000,
  },
  useMessageQueue: true,
  messageQueueOptions: {
    maxConcurrent: 10,
    maxQueueSize: 1_000,
    maxRetries: 3,
    processingTimeout: 30_000,
  },
  parallelEventHandling: true,
  eventTimeout: 60_000,
  autoRegisterControllers: false,
});

bot.registerControllers([StatsController]);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    bot.stop();
    process.exit(0);
  });
}

bot.run().catch((error) => {
  console.error(error);
  process.exit(1);
});
