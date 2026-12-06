# 다중 연결·메시지 큐·웹훅

## 연결과 재연결 (단일 연결)

기본 모드는 `ws://<irisUrl>/ws` 하나에 WebSocket 으로 연결합니다.

- 끊기면 1초부터 두 배씩(최대 30초) 늘려 가며 **연결될 때까지** 다시 시도합니다.
- 30초마다 ping 을 보내 응답이 없으면 끊고 다시 연결합니다.
- `connectionOptions` 로 조절합니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000', {
  connectionOptions: {
    maxReconnectAttempts: 0,       // 0/미지정 = 무제한. 숫자를 주면 그만큼 실패 후 run() 이 예외
    initialReconnectDelay: 1_000,
    maxReconnectDelay: 30_000,
    connectionTimeout: 10_000,
  },
});
```

## 다중 연결

여러 기기(여러 Iris)를 한 봇 프로세스로 처리합니다. 생성자의 `irisUrl` 은 `default` 연결이 되고,
`connections` 의 항목이 추가됩니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', process.env.IRIS_URL ?? '127.0.0.1:3000', {
  multiConnection: true,
  connections: [
    { id: 'phone-2', url: process.env.IRIS_URL_2 ?? '127.0.0.1:3001' },
    { id: 'phone-3', url: process.env.IRIS_URL_3 ?? '127.0.0.1:3002', enabled: false },
  ],
  connectionOptions: {
    healthCheckInterval: 30_000, // 연결 확인 주기
  },
});

// 실행 중에 연결 추가
bot.addConnection({ id: 'phone-4', url: '127.0.0.1:3003' });
```

- `ConnectionConfig`: `{ id, url, enabled?, priority?, token?, tlsFingerprint? }`. `token`·`tlsFingerprint` 는
  [Iris-EX](../README.md#iris-ex-와-함께-쓰기)용이며 연결마다 따로 적습니다(봇의 `token` 을 다른 Iris 로 보내지 않음).
- 메시지가 들어온 연결은 `context.connectionId` 로 알 수 있고, `context.reply()` 등은
  **그 연결의 Iris** 로 나갑니다.
- `bot.api` 는 항상 `default` 연결입니다. 예약 메시지도 `default` 로 나갑니다.
- `bot.getBotId(connectionId?)`: 연결별 봇 계정 ID
- `bot.getConnectionStats()`: `{ total, connected, disconnected, error, totalMessages }` (다중 연결이 아니면 `null`)

## 메시지 큐

기본으로 켜져 있습니다(`useMessageQueue: true`). 받은 이벤트를 큐에 넣고 동시에 최대
`maxConcurrent` 개까지 처리합니다. 메시지가 몰려도 이벤트를 놓치지 않게 해 줍니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000', {
  useMessageQueue: true,
  messageQueueOptions: {
    maxConcurrent: 10,        // 동시 처리 수
    maxQueueSize: 1_000,      // 넘치면 버리고 경고 로그
    maxRetries: 3,            // 처리 실패 시 재시도
    retryDelay: 100,          // 재시도 간격 (ms)
    processingTimeout: 30_000,
    priorityEnabled: false,
  },
});

setInterval(() => console.log(bot.getQueueStats()), 60_000);
// { queued, processing, completed, failed, dropped, avgProcessingTime }
```

큐를 끄면(`useMessageQueue: false`) 이벤트를 받는 즉시 처리합니다.

## 핸들러 병렬 실행

- `parallelEventHandling`(기본 `true`): 같은 이벤트에 등록된 핸들러·컨트롤러를 동시에 실행합니다.
  `false` 면 등록 순서대로 실행합니다.
- `eventTimeout`(기본 30초): 핸들러가 이 시간 안에 끝나지 않으면 `error` 이벤트를 보냅니다.
  핸들러 자체를 멈추지는 않습니다.

## HTTP 웹훅 모드

Iris 가 이벤트를 HTTP 로 보내도록(`endpoint` 설정) 구성했다면 WebSocket 대신 웹훅 서버로 받을 수 있습니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000', {
  httpMode: true,
  webhookPort: 3001,            // 기본 3001
  webhookPath: '/webhook/message', // 기본값
});

bot.run();
// Iris 설정: await bot.api.setConfig('endpoint', { endpoint: 'http://<봇 서버>:3001/webhook/message' });
```

- `POST <webhookPath>` 로 `{ room, sender, json }` 또는 `{ room, sender, raw }` 를 받습니다.
- `GET /health` 는 `{ status: 'OK', mode: 'webhook', bot }` 를 돌려줍니다.
- 웹훅 서버에는 인증이 없습니다. 외부에 열지 말고 같은 네트워크·터널 안에서만 쓰세요.
