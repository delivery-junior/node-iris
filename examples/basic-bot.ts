/**
 * 가장 단순한 봇: 데코레이터 없이 bot.on() 으로 이벤트를 받습니다.
 *
 * 실행:
 *   IRIS_URL=127.0.0.1:3000 npx ts-node examples/basic-bot.ts
 *
 * Iris-EX 라면 IRIS_TOKEN(접속 토큰)을, https:// 주소에 자체 서명 인증서라면 IRIS_TLS_FINGERPRINT 도 함께 줍니다.
 */
import { Bot, ChatContext, ErrorContext } from '@delivery-junior/node-iris';

const IRIS_URL = process.env.IRIS_URL ?? '127.0.0.1:3000';

const bot = new Bot('BasicBot', IRIS_URL, {
  logLevel: 'info',
  // upstream Iris 에서는 둘 다 비워 둡니다
  token: process.env.IRIS_TOKEN,
  tlsFingerprint: process.env.IRIS_TLS_FINGERPRINT,
});

// 일반 대화 메시지
bot.on('message', async (context: ChatContext) => {
  // bot.on 핸들러는 봇 자신의 메시지도 받으므로 직접 걸러 줍니다
  if (context.isMine()) return;

  const { command, param } = context.message;

  if (command === '!안녕') {
    const name = await context.sender.getName();
    await context.reply(`${name ?? '익명'}님, 안녕하세요!`);
  }

  if (command === '!에코' && param) {
    await context.reply(param);
  }

  // 사진이 오면 장 수를 알려 줌
  if (context.message.image) {
    await context.reply(`사진 ${context.message.image.url.length}장을 받았어요.`);
  }
});

// 입장 / 퇴장
bot.on('new_member', async (context: ChatContext) => {
  const name = await context.sender.getName();
  await context.reply(`${name ?? '새 멤버'}님, 환영합니다!`);
});

bot.on('del_member', async (context: ChatContext) => {
  const name = await context.sender.getName();
  await context.reply(`${name ?? '멤버'}님이 나갔습니다.`);
});

// 핸들러에서 던진 예외·타임아웃
bot.on('error', (error: ErrorContext) => {
  console.error(`[${error.event}] ${error.exception.message}`);
});

process.once('SIGINT', () => {
  bot.stop();
  process.exit(0);
});

bot.run().catch((error) => {
  console.error('봇 시작 실패:', error);
  process.exit(1);
});
