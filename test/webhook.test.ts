/**
 * WebhookManager / HTTP 웹훅 모드: 127.0.0.1 의 빈 포트에 웹훅 서버를 띄우고 요청을 보냅니다.
 * 답장은 가짜 Iris 서버가 받습니다. 외부 네트워크에는 연결하지 않습니다.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import {
  BaseController,
  Bot,
  BotCommand,
  ChatContext,
  MessageController,
} from '../dist';
import { WebhookManager } from '../dist/services/bot/WebhookManager';
import { freePort, startFakeIris, waitFor } from './fake-iris';

function quietLogger(): any {
  const errors: string[] = [];
  return {
    info() {},
    debug() {},
    warn() {},
    error: (m: string) => errors.push(m),
    errors,
  };
}

/** keep-alive 없이 요청 하나 (서버가 바로 닫힐 수 있도록) */
function request(
  port: number,
  method: string,
  path: string,
  body?: string,
  contentType = 'application/json'
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        agent: false,
        headers: body
          ? {
              'Content-Type': contentType,
              'Content-Length': Buffer.byteLength(body),
            }
          : {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            json: text ? JSON.parse(text) : null,
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/** 서버가 listen 을 마칠 때까지 /health 로 확인 */
async function waitForHealth(port: number) {
  for (let i = 0; i < 100; i++) {
    try {
      await request(port, 'GET', '/health');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  throw new Error('webhook server did not start');
}

async function startWebhook(options: { path?: string } = {}) {
  const port = await freePort();
  const logger = quietLogger();
  const wm = new WebhookManager('HookBot', logger, { port, ...options });
  const received: any[] = [];
  wm.setMessageHandler(async (data) => {
    received.push(data);
    if (data.raw?.message === 'throw') throw new Error('handler exploded');
  });
  wm.start();
  await waitForHealth(port);
  return { wm, port, received, logger };
}

test('WebhookManager: /health 는 모드와 봇 이름을 알려 준다', async () => {
  const { wm, port } = await startWebhook();
  const res = await request(port, 'GET', '/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { status: 'OK', mode: 'webhook', bot: 'HookBot' });
  wm.stop();
});

test('WebhookManager: json / raw / 본문 전체 세 가지 형식을 IrisRequest 로 바꾼다', async () => {
  const { wm, port, received } = await startWebhook({ path: '/hook' });

  const withJson = await request(
    port,
    'POST',
    '/hook',
    JSON.stringify({ room: 'R1', sender: 'S1', json: { message: 'a' } })
  );
  assert.deepEqual(withJson.json, { status: 'OK', processed: true });

  await request(
    port,
    'POST',
    '/hook',
    JSON.stringify({ room: 'R2', sender: 'S2', raw: { message: 'b' } })
  );
  // Iris 가 text/plain 으로 보내도 JSON 으로 읽는다
  await request(
    port,
    'POST',
    '/hook',
    JSON.stringify({ message: 'c', chat_id: '1' }),
    'text/plain'
  );

  assert.deepEqual(received, [
    { room: 'R1', sender: 'S1', raw: { message: 'a' } },
    { room: 'R2', sender: 'S2', raw: { message: 'b' } },
    { room: 'Unknown', sender: 'Unknown', raw: { message: 'c', chat_id: '1' } },
  ]);
  wm.stop();
});

test('WebhookManager: 핸들러가 실패하면 500 과 오류 메시지를 돌려준다', async () => {
  const { wm, port, logger } = await startWebhook();
  const res = await request(
    port,
    'POST',
    '/webhook/message',
    JSON.stringify({ raw: { message: 'throw' } })
  );
  assert.equal(res.status, 500);
  assert.deepEqual(res.json, {
    error: 'Internal server error',
    details: 'handler exploded',
  });
  assert.ok(logger.errors.includes('Webhook processing error:'));
  wm.stop();
});

test('WebhookManager: 본문이 없으면 400', async () => {
  const { wm, port, received } = await startWebhook();
  const res = await request(port, 'POST', '/webhook/message');
  assert.equal(res.status, 400);
  assert.deepEqual(res.json, { error: 'No data received' });
  assert.equal(received.length, 0);
  wm.stop();
});

test('Bot httpMode: 봇 ID 를 미리 받고, 웹훅으로 받은 명령에 Iris 로 답장한다', async () => {
  @MessageController
  class HookController extends BaseController {
    @BotCommand('!훅')
    async hook(context: ChatContext) {
      await context.reply(`받음 ${context.message.param ?? ''}`.trim());
    }
  }

  const iris = await startFakeIris({ botId: 777 });
  const webhookPort = await freePort();
  const bot = new Bot('HookBot', iris.address, {
    httpMode: true,
    webhookPort,
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.addController(new HookController());
  void bot.run(); // 웹훅 모드는 끝나지 않는 Promise 를 돌려줌
  await waitFor(() => bot.getBotId() === '777', 3000, 'bot id');
  await waitForHealth(webhookPort);

  const res = await request(
    webhookPort,
    'POST',
    '/webhook/message',
    JSON.stringify({
      room: 'Room',
      sender: 'User',
      json: {
        id: '1',
        chat_id: '100',
        user_id: '200',
        type: 1,
        message: '!훅',
        attachment: '',
        v: JSON.stringify({ origin: 'MSG' }),
      },
    })
  );
  assert.equal(res.status, 200);
  await waitFor(() => iris.requests.some((r) => r.path === '/reply'));
  const reply = iris.requests.find((r) => r.path === '/reply')!;
  assert.equal(reply.body.data, '받음');
  assert.equal(String(reply.body.room), '100');

  bot.stop();
  await iris.close();
});
