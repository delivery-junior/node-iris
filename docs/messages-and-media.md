# 메시지·미디어 보내기

## 받은 메시지 읽기

핸들러는 `ChatContext` 하나를 받습니다.

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function handler(context: ChatContext) {
  context.room.name;                 // 방 이름
  context.room.getIdAsString();      // 방 ID (문자열)
  context.sender.getIdAsString();    // 보낸 사람 ID
  await context.sender.getName();    // 보낸 사람 이름 (없으면 null)
  await context.sender.getType();    // HOST | MANAGER | NORMAL | BOT | UNKNOWN | REAL_PROFILE
  context.message.msg;               // 본문 (피드는 객체)
  context.message.command;           // 첫 단어
  context.message.param;             // 첫 단어 뒤 나머지 (없으면 undefined)
  context.message.baseType;          // 1=텍스트, 2=사진 … (16384 비트 제외)
  context.message.attachment;        // 첨부 정보 (파싱된 객체)
  context.isMine();                  // 봇 자신이 보낸 메시지인지
  context.getThreadId();             // 스레드 ID 또는 null
  context.connectionId;              // 다중 연결일 때 어느 Iris 에서 왔는지
  context.raw;                       // Iris 가 보낸 원본 (chat_logs 행)
}
```

ID 는 64비트 정수라 JavaScript `number` 로 다루면 값이 바뀔 수 있습니다. 항상
`getIdAsString()`(또는 `getIdAsBigInt()`)을 쓰세요.

### 답장의 원문, 앞뒤 메시지

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function history(context: ChatContext) {
  const source = await context.getSource();        // 답장한 원래 메시지 (아니면 null)
  const previous = await context.getPreviousChat(); // 같은 방 바로 이전 메시지
  const next = await context.getNextChat(2);       // 두 번째 다음 메시지
  console.log(source?.message.msg, previous?.message.msg, next?.message.msg);
}
```

## 텍스트 답장

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function replies(context: ChatContext) {
  await context.reply('같은 방으로');
  await context.reply('다른 방으로', '<room-id>');
  await context.reply('같은 스레드로', undefined, context.getThreadId());
}
```

핸들러 밖(시작 작업, 타이머 등)에서는 `bot.api` 를 씁니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000');

setInterval(() => {
  bot.api.reply('<room-id>', '정각 알림').catch(console.error);
}, 60 * 60_000);
```

메시지 전송 속도는 Iris 쪽 설정(`sendrate`)이 정합니다. 너무 많이 보내면 카카오톡이 제한할 수 있습니다.

Iris 의 응답("Enqueued")은 큐에 넣었다는 뜻일 뿐입니다. Iris-EX 에서 방에 실제로 나갔는지 확인하려면 마지막 인자로
`{ confirm: true }` 를 줍니다 — 결과·예외·`getSendHealth()` 는 [README 의 실제로 나갔는지 확인하기](../README.md#실제로-나갔는지-확인하기-iris-ex) 를 보세요.

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function important(context: ChatContext) {
  const res = await context.reply('중요한 알림', undefined, null, {
    confirm: true,
    timeoutMs: 20_000,
    throwOnTimeout: false,
  });
  console.log(res.confirmed); // 'delivered' | 'timeout' | 'unsupported' | 'unknown'
}
```

## 이미지

`replyMedia(files, roomId?, threadId?)` — `files` 는 하나 또는 배열이고 각 항목은 다음 중 하나입니다.

- `Buffer` / `Uint8Array`
- `http(s)://` 주소 (내려받아서 보냄)
- `data:` URI
- 파일 경로
- `{ name, data, mime? }` — 이름을 붙인 이미지

```ts
import { readFileSync } from 'node:fs';
import { ChatContext } from '@delivery-junior/node-iris';

async function images(context: ChatContext) {
  await context.replyMedia(readFileSync('./chart.png'));
  await context.replyMedia(['./a.jpg', './b.jpg']); // 여러 장
  await context.replyMedia({ name: 'chart.png', data: './chart.png', mime: 'image/png' });

  // 주소에서 내려받아 보냄. 하나라도 실패하면 보내지 않고 예외
  await context.replyImageUrl('https://example.com/cat.jpg');
  await context.replyImageUrls(['https://example.com/1.jpg', 'https://example.com/2.jpg']);
}
```

`replyMedia` 는 변환에 실패한 항목을 건너뛰고 나머지만 보냅니다(irispy-client 와 같은 동작).

## 동영상·음성·파일

`replyFile(file, kind?, roomId?, threadId?)` — 한 번에 하나.
`kind`: `'media'`(기본, Iris 가 종류 판단) | `'video'` | `'audio'` | `'file'`

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function files(context: ChatContext) {
  await context.replyFile({ name: 'report.pdf', data: './report.pdf' }, 'file');
  await context.replyFile({ name: 'clip.mp4', data: './clip.mp4', mime: 'video/mp4' }, 'video');
}
```

## 받은 사진 내려받기

사진 메시지(타입 2, 27, 71)는 `context.message.image` 가 있습니다.

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function savePhotos(context: ChatContext) {
  const image = context.message.image;
  if (!image) return;
  console.log(image.url);                 // 주소 목록
  const buffers = await image.getImg();   // Buffer[] | null (한 번 받으면 기억)
  console.log(buffers?.map((b) => b.length));
}
```

프로필 사진은 `context.sender.avatar.getUrl()` / `getImg()` 로 얻습니다.

## 카카오링크

카카오 개발자 사이트에서 만든 메시지 템플릿으로 카드형 메시지를 보냅니다.
`KakaoLink`(별칭 `IrisLink`)는 Iris 의 `/aot` 로 봇 계정 토큰을 받아 로그인합니다.

> **Iris-EX**: `KakaoLink` 는 `Bot` 과 따로 만드는 객체라서 `Bot` 에 준 `token`·`tlsFingerprint` 를 물려받지 않습니다.
> 네 번째 인자로 직접 넘기세요 — `new KakaoLink('https://127.0.0.1:3000', appKey, origin, { token, tlsFingerprint })`.
> 빠뜨리면 `/aot` 요청이 `Iris token missing (HTTP 401)` 로 실패합니다.

```ts
import {
  KakaoLink,
  KakaoLinkException,
  KakaoLinkReceiverNotFoundException,
} from '@delivery-junior/node-iris';

const link = new KakaoLink(
  '127.0.0.1:3000',               // Iris 주소 (IP:PORT, http:// 없이)
  process.env.KAKAOLINK_APP_KEY,  // Kakao Developers 앱의 JavaScript 키
  process.env.KAKAOLINK_ORIGIN    // 그 앱에 등록한 사이트 도메인 (예: https://example.com)
);

async function sendCard() {
  try {
    await link.send('받을 방 이름', 12345, { title: '제목', description: '설명' });
  } catch (error) {
    if (error instanceof KakaoLinkReceiverNotFoundException) {
      console.error('방을 찾지 못함');
    } else if (error instanceof KakaoLinkException) {
      console.error(error.message);
    }
  }
}
```

`send(receiverName, templateId, templateArgs, appKey?, origin?, searchExact = true, searchFrom = 'ALL', searchRoomType = 'ALL')`

- `receiverName`: 방 이름 또는 친구 이름. `searchExact` 가 `true` 면 정확히 같은 이름만 찾습니다.
- `searchFrom`: `'ALL' | 'FRIENDS' | 'CHATROOMS'`
- `searchRoomType`: `'ALL' | 'OpenMultiChat' | 'MultiChat' | 'DirectChat'`
- 첫 `send()` 때 자동으로 로그인합니다. 미리 로그인하려면 `await link.init()`.
- 예외: `KakaoLinkReceiverNotFoundException`, `KakaoLinkLoginException`, `KakaoLink2FAException`,
  `KakaoLinkSendException` (모두 `KakaoLinkException` 상속)

## Iris API 직접 쓰기

`bot.api` / `context.api` 는 [`IrisAPI`](./api-reference.md#irisapi) 입니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000');

async function inspect() {
  const rooms = await bot.api.getRooms(20);
  for (const room of rooms) console.log(room.id, room.name);

  const members = await bot.api.getRoomMembers(rooms[0].id);
  console.log(members.map((m) => m.nickname));

  const page = await bot.api.getChatMessages(rooms[0].id, { limit: 50 });
  console.log(page.items.length, page.hasMore);

  const hits = await bot.api.search('회의', { limit: 10 });
  console.log(hits.map((h) => h.preview));
}
```

일부 엔드포인트는 최신 Iris 에만 있습니다. 없는 Iris 에서는 `null`/빈 배열을 돌려주거나 DB 조회로 대신합니다.
