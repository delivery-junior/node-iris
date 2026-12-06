/**
 * WebhookManager 테스트: 실제 Iris 에 연결하지 않고 로컬 HTTP 서버를
 * 임의 포트(0)로 띄워 웹훅 수신 경로와 본문 변환을 확인합니다.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import '../dist'; // 경로 별칭(@/) 등록 (src/paths.ts)
import { Logger } from '../dist';
import { WebhookManager } from '../dist/services/bot/WebhookManager';

interface Captured {
  room: string;
  sender: string;
  raw: Record<string, unknown>;
}

function serverOf(manager: WebhookManager): http.Server {
  return (manager as unknown as { httpServer: http.Server }).httpServer;
}

function portOf(manager: WebhookManager): number {
  const address = serverOf(manager).address();
  assert.ok(address !== null && typeof address === 'object');
  return address.port;
}

async function waitUntilHealthy(url: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === 200) return;
    } catch {
      // 서버가 아직 listen 중일 수 있음
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail('웹훅 서버가 제시간에 응답하지 않았습니다');
}

async function closeServer(t: { after(fn: () => void | Promise<void>): void }, manager: WebhookManager): Promise<void> {
  const server = serverOf(manager);
  t.after(async () => {
    server.closeAllConnections?.();
    server.closeIdleConnections?.();
    const closed = new Promise<void>((resolve) => server.once('close', () => resolve()));
    manager.stop();
    await closed;
  });
}

describe('WebhookManager', () => {
  it('GET /health 는 상태를 반환한다', async (t) => {
    const manager = new WebhookManager('TestBot', new Logger('test-webhook', { logLevel: 'error' }), { port: 0 });
    manager.start();
    await closeServer(t, manager);
    const port = portOf(manager);
    await waitUntilHealthy(`http://127.0.0.1:${port}/health`);

    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'OK', mode: 'webhook', bot: 'TestBot' });
  });

  it('json 필드 본문은 raw 로 바뀌어 콜백에 전달된다', async (t) => {
    const captured: Captured[] = [];
    const manager = new WebhookManager('TestBot', new Logger('test-webhook', { logLevel: 'error' }), { port: 0 });
    manager.setMessageHandler(async (data) => {
      captured.push({ room: data.room, sender: data.sender, raw: data.raw as Record<string, unknown> });
    });
    manager.start();
    await closeServer(t, manager);
    const port = portOf(manager);
    await waitUntilHealthy(`http://127.0.0.1:${port}/health`);

    const res = await fetch(`http://127.0.0.1:${port}/webhook/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room: '100', sender: '200', json: { text: 'hello' } }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'OK', processed: true });
    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0], { room: '100', sender: '200', raw: { text: 'hello' } });
  });

  it('raw 필드 본문은 그대로 콜백에 전달된다', async (t) => {
    const captured: Captured[] = [];
    const manager = new WebhookManager('TestBot', new Logger('test-webhook', { logLevel: 'error' }), { port: 0 });
    manager.setMessageHandler(async (data) => {
      captured.push({ room: data.room, sender: data.sender, raw: data.raw as Record<string, unknown> });
    });
    manager.start();
    await closeServer(t, manager);
    const port = portOf(manager);
    await waitUntilHealthy(`http://127.0.0.1:${port}/health`);

    const res = await fetch(`http://127.0.0.1:${port}/webhook/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room: '101', sender: '201', raw: { type: 'text', data: 'bye' } }),
    });
    assert.equal(res.status, 200);
    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0], { room: '101', sender: '201', raw: { type: 'text', data: 'bye' } });
  });

  it('그 외 본문은 room·sender 기본값과 함께 raw 로 전달된다', async (t) => {
    const captured: Captured[] = [];
    const manager = new WebhookManager('TestBot', new Logger('test-webhook', { logLevel: 'error' }), { port: 0 });
    manager.setMessageHandler(async (data) => {
      captured.push({ room: data.room, sender: data.sender, raw: data.raw as Record<string, unknown> });
    });
    manager.start();
    await closeServer(t, manager);
    const port = portOf(manager);
    await waitUntilHealthy(`http://127.0.0.1:${port}/health`);

    const res = await fetch(`http://127.0.0.1:${port}/webhook/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'no room info' }),
    });
    assert.equal(res.status, 200);
    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0], { room: 'Unknown', sender: 'Unknown', raw: { message: 'no room info' } });
  });

  it('빈 본문은 400 으로 거절한다', async (t) => {
    const manager = new WebhookManager('TestBot', new Logger('test-webhook', { logLevel: 'error' }), { port: 0 });
    manager.start();
    await closeServer(t, manager);
    const port = portOf(manager);
    await waitUntilHealthy(`http://127.0.0.1:${port}/health`);

    const res = await fetch(`http://127.0.0.1:${port}/webhook/message`, { method: 'POST' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'No data received' });
  });
});
