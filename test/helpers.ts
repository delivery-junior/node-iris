/**
 * 테스트 도우미: 실제 Iris 에 연결하지 않고 Bot 에 가짜 이벤트를 넣습니다.
 * (모든 ID·이름은 임의의 예시 값입니다.)
 */
import { Bot, BotOptions } from '../dist';

export interface Sent {
  roomId: string;
  message: string;
  threadId?: unknown;
}

export interface TestBot {
  bot: Bot;
  sent: Sent[];
  /** 가짜 채팅 이벤트를 넣고 핸들러가 끝날 때까지 잠시 기다립니다 */
  push(
    message: string,
    extra?: { origin?: string; userId?: string; roomId?: string; type?: number }
  ): Promise<void>;
}

let nextLogId = 1000;

export function createTestBot(options: BotOptions = {}): TestBot {
  const bot = new Bot('TestBot', '127.0.0.1:3000', {
    logLevel: 'error',
    useMessageQueue: false,
    autoRegisterControllers: false,
    ...options,
  });

  const sent: Sent[] = [];
  const api: any = bot.api;
  api.reply = async (roomId: string, message: string, threadId?: unknown) => {
    sent.push({ roomId: String(roomId), message, threadId });
    return { success: true };
  };
  // HasRole/IsAdmin 이 묻는 권한 조회: 항상 방장(1)
  api.query = async () => [{ link_member_type: 1 }];

  const push: TestBot['push'] = async (message, extra = {}) => {
    const raw = {
      id: String(nextLogId++),
      chat_id: extra.roomId ?? '100',
      user_id: extra.userId ?? '200',
      type: extra.type ?? 1,
      message,
      attachment: '',
      v: JSON.stringify({ origin: extra.origin ?? 'MSG' }),
    };
    await (bot as any).messageProcessor.processIrisRequest({
      raw,
      room: 'Test Room',
      sender: 'Tester',
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
  };

  return { bot, sent, push };
}
