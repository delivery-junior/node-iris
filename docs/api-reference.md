# API 레퍼런스

`@delivery-junior/node-iris` 가 내보내는 모든 공개 API 입니다. 기본 내보내기(`default`)는 `Bot` 입니다.

```ts
import Bot, { ChatContext, IrisAPI } from '@delivery-junior/node-iris';
```

ID 를 받는 인자는 대부분 `string | number | bigint` 를 받습니다(`IdLike`). 64비트 ID 는 `number` 로 쓰면
값이 바뀔 수 있으니 문자열이나 `bigint` 를 쓰세요.

- [Bot](#bot)
- [ChatContext · Room · User · Avatar · Message · ChatImage · ErrorContext](#chatcontext)
- [IrisAPI · IrisApiError · IrisReplyError](#irisapi)
- [KakaoLink (IrisLink)](#kakaolink)
- [데코레이터](#데코레이터)
- [BatchScheduler](#batchscheduler)
- [MultiConnectionManager · AsyncMessageQueue](#multiconnectionmanager--asyncmessagequeue)
- [유틸리티 (Logger, Config, EventEmitter, parseIrisJson …)](#유틸리티)
- [메시지 타입 헬퍼](#메시지-타입-헬퍼)
- [타입](#타입)

---

## Bot

```typescript
new Bot(name: string, irisUrl: string, options?: BotOptions)
```

`irisUrl` 은 `IP:PORT` 또는 `HOST:PORT`. 앞에 `http://`(`ws://`)를 붙여도 같고, `https://`(`wss://`)를 붙이면 HTTPS/WSS 로
접속합니다([Iris-EX](../README.md#iris-ex-와-함께-쓰기)). 끝의 `/` 하나는 떼어 내고, 경로·쿼리·계정 정보가 든 주소는 받지 않습니다.
형식이 틀리면 생성자가 예외를 던집니다. 새 `Bot` 을 만들면 그것이 `Bot.getInstance()` 가 됩니다.

### BotOptions

| 이름 | 타입 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `logLevel` | `'error' \| 'warn' \| 'info' \| 'debug'` | `'info'` | 라이브러리 로그 수준 |
| `saveChatLogs` | `boolean` | `false` | `./logs/chat.log` 에 대화 저장 |
| `autoRegisterControllers` | `boolean` | `true` | 데코레이터가 붙은 컨트롤러 자동 등록 |
| `ignoreOwnMessages` | `boolean` | `true` | 컨트롤러가 봇 자신의 메시지를 무시 |
| `maxWorkers` | `number` | | 내부 EventEmitter 옵션 |
| `parallelEventHandling` | `boolean` | `true` | 핸들러 병렬 실행 |
| `eventTimeout` | `number` (ms) | `30000` | 핸들러 시간 초과 → `error` 이벤트 |
| `useMessageQueue` | `boolean` | `true` | 메시지 큐 사용 |
| `messageQueueOptions` | `MessageQueueOptions` | | [메시지 큐](./multi-connection.md#메시지-큐) |
| `multiConnection` | `boolean` | `false` | 다중 연결 |
| `connections` | `ConnectionConfig[]` | | 추가 연결 |
| `connectionOptions` | `MultiConnectionManagerOptions` | | 재연결·연결 확인 |
| `httpMode` | `boolean` | `false` | 웹훅 모드 |
| `webhookPort` | `number` | `3001` | 웹훅 포트 |
| `webhookPath` | `string` | `/webhook/message` | 웹훅 경로 |
| `bannedUsers` | `Array<string \| number \| bigint>` | `BANNED_USERS` 환경 변수, 없으면 `[]` | `@IsNotBanned` 차단 목록. 빈 목록 = 아무도 막지 않음 |
| `token` | `string` | | Iris-EX 접속 토큰. 모든 HTTP 요청·WebSocket 연결에 `Authorization: Bearer` 헤더로 보냄 (주소·로그에 넣지 않음). `connections` 에는 적용되지 않음 |
| `tlsFingerprint` | `string` | | `https://` 주소에서 받아들일 서버 인증서의 SHA-256 지문 (`AB:CD:…`, 콜론 없이도 가능, 대소문자 무관). 다르면 연결하지 않음. 없으면 일반 CA 검증 |

### 속성·메서드

| 이름 | 설명 |
| --- | --- |
| `name: string` | 봇 이름 (도움말 제목 등에 사용) |
| `api: IrisAPI` | 기본 연결의 Iris API |
| `run(): Promise<void>` | 시작 작업 → 스케줄러 → 큐 → 연결. 단일 연결 모드에서는 연결이 끝날 때까지(보통 계속) 대기 |
| `stop(): void` | 스케줄러·큐·연결·웹훅 종료 |
| `on(event, handler)` | `'chat' \| 'message' \| 'new_member' \| 'del_member' \| 'feed' \| 'unknown' \| 'error'`. `error` 는 컨트롤러 메서드·핸들러 예외를 `ErrorContext` 로 받음 |
| `off(event, handler)` | 핸들러 제거 |
| `onEvent(name)` | 메서드 데코레이터 형태로 핸들러 등록 |
| `addController(controller)` / `addControllers(...controllers)` | 컨트롤러 인스턴스 등록 |
| `registerControllers(classes)` | 컨트롤러 클래스 등록 (배치·시작 컨트롤러 포함) |
| `addConnection(config)` | 다중 연결 모드에서 연결 추가 |
| `getBotId(connectionId?)` | 봇 계정 ID. 연결 전이면 `undefined` |
| `getServerInfo(): Promise<IrisServerInfo \| null>` | Iris-EX 의 `GET /ex/info` (버전, 인증·TLS 상태, 감지 방식). upstream Iris 면 `null`. 자동으로 부르지 않음 |
| `getSendHealth(): Promise<IrisSendHealth>` | 보내는 길 상태 (`/ex/info` 의 `send`). `{ supported, status: 'ok' \| 'degraded' \| 'unknown', text, media, send }`. upstream Iris 면 `supported: false`, `status: 'unknown'` |
| `getConnectionStats()` | 다중 연결 통계 또는 `null` |
| `getQueueStats()` | 메시지 큐 통계 또는 `null` |
| `static getInstance(): Bot \| null` | 마지막으로 만든 Bot |
| `static requireInstance(): Bot` | 위와 같되 없으면 예외 |
| `static getGlobalLogLevel()` / `static createLogger(name)` | 로그 수준 / 같은 수준의 Logger 생성 |

---

## ChatContext

이벤트 하나.

| 이름 | 설명 |
| --- | --- |
| `room: Room` | 방 |
| `sender: User` | 보낸 사람 |
| `message: Message` | 메시지 |
| `raw: IrisRawData` | Iris 원본 데이터 (`chat_logs` 행) |
| `api: IIrisAPI` | 이 이벤트가 온 연결의 API |
| `connectionId?: string` | 다중 연결에서 연결 ID (`default`, `webhook`, …) |
| `extension?: IrisExtension` | Iris extension 을 켰을 때의 확장 정보 |
| `reply(message, roomId?, threadId?, options?)` | 텍스트 답장 |
| `replyMedia(files, roomId?, threadId?, options?)` | 이미지 답장 (`IrisMediaInput \| IrisMediaInput[]`) |
| `replyImageUrl(url, roomId?, threadId?, options?)` / `replyImageUrls(urls, …)` | 주소의 이미지를 받아 보냄 |
| `replyFile(file, kind = 'media', roomId?, threadId?, options?)` | 동영상·음성·파일 |

답장 메서드는 `IrisAPI` 의 결과를 그대로 돌려줍니다(1.9 까지는 `void`). `options` 는 아래 [보낸 결과 확인](#보낸-결과-확인-iris-ex).
| `getSource(): Promise<ChatContext \| null>` | 답장의 원문 |
| `getPreviousChat(n = 1)` / `getNextChat(n = 1)` | 같은 방 앞뒤 메시지 |
| `getThreadId(): string \| null` | 스레드 ID |
| `isMine(): boolean` | 봇 자신의 메시지인지 |
| `static fromFrame(frame, api, { botId?, connectionId? })` | Iris 프레임(`/ws`, `api.getChat()` 결과)으로 생성 |

### Room

| 이름 | 설명 |
| --- | --- |
| `id: bigint`, `name: string` | ID, 이름 |
| `getIdAsString()`, `getIdAsBigInt()` | ID |
| `getType(): Promise<string \| null>` | 방 종류 (`OM`=오픈채팅 단체, `OD`=오픈채팅 1:1, `MultiChat`, `DirectChat` …) |

### User

| 이름 | 설명 |
| --- | --- |
| `id: bigint`, `avatar: Avatar` | ID, 프로필 사진 |
| `getIdAsString()`, `getIdAsBigInt()`, `getChatIdAsString()` | ID, 이 사용자를 본 방 ID |
| `getName({ refresh? }): Promise<string \| null>` | 표시 이름 (이벤트에 실려 온 값 → Iris 조회) |
| `getType(): Promise<string \| null>` | `HOST`, `MANAGER`, `NORMAL`, `BOT`, `UNKNOWN`, `REAL_PROFILE` |
| `isBot(): boolean` | 봇 계정 자신인지 |

### Avatar

`getUrl(): Promise<string | null>`, `getImg(): Promise<Buffer | null>`, `getIdAsString()`.

### Message

| 이름 | 설명 |
| --- | --- |
| `id: bigint`, `getIdAsString()`, `getIdAsBigInt()` | 로그 ID |
| `type: number` / `baseType: number` | Iris 가 준 타입 / 16384 비트를 뗀 타입 |
| `msg: string \| FeedType…` | 본문. 피드(타입 0)는 파싱된 객체 |
| `attachment` | 파싱된 첨부 |
| `v: VField \| null` | `v` 열 (origin, isMine, enc …) |
| `command: string` | 첫 단어. 명령어 핸들러 안에서는 일치한 전체 명령어 |
| `param?: string`, `hasParam: boolean` | 나머지 인자 |
| `image?: ChatImage` | 사진 메시지일 때 |
| `ready: Promise<void>` | 긴 메시지(3900자 이상) 본문을 다 받으면 완료. 봇 이벤트로 받은 메시지는 이미 완료 |
| `isNormalMessage()`, `isPhotoMessage()`, `isVideoMessage()`, `isAudioMessage()`, `isEmoticonMessage()`, `isOldEmoticonMessage()`, `isBigEmoticonMessage()`, `isMobileEmoticonMessage()`, `isPCEmoticonMessage()`, `isMapMessage()`, `isProfileMessage()`, `isFileMessage()`, `isReplyMessage()`, `isMultiPhotoMessage()`, `isNewMultiPhotoMessage()`, `isImageMessage()` | 메시지 종류 |
| `isStringMessage()`, `isFeedMessage()`, `getFeedLogMessage()` | 본문 형태, 피드 설명문 |
| `isInviteUserFeed()`, `isLeaveUserFeed()`, `isOpenChatJoinUserFeed()`, `isOpenChatKickedUserFeed()`, `isOpenChatPromoteManagerFeed()`, `isOpenChatDemoteManagerFeed()`, `isDeleteMessageFeed()`, `isOpenChatHandOverHostFeed()`, `isOpenChatHideMessageFeed()`, `isOpenChatAdminDeleteMessageFeed()`, `isTalkBoardFeed()` | 피드 종류 |
| `hasMentionAttachment()`, `hasPhotoAttachment()`, `hasMultiPhotoAttachment()`, `hasNewMultiPhotoAttachment()`, `hasVideoAttachment()`, `hasAudioAttachment()`, `hasReplyAttachment()`, `hasFileAttachment()` | 첨부 종류 |
| `getParameterForCommand(cmd)`, `hasParameterForCommand(cmd)` | 특정 명령어 기준 인자 |

생성자: `new Message(id, type, msg, attachment, v)`.

### ChatImage

`url: string[]`, `getImg(): Promise<Buffer[] | null>` (결과를 기억).

### ErrorContext

`event: string`, `func: Function`, `exception: Error`, `args: any[]`. `error` 이벤트로 전달됩니다.

---

## IrisAPI

```typescript
new IrisAPI(endpoint: string, options?: IrisAPIOptions) // endpoint 예: 'http://127.0.0.1:3000'
```

`IrisAPIOptions`: `timeout`(ms, 기본 30000), `memberCacheTtlMs`(기본 30000, 0 이면 캐시 안 함),
`token`·`tlsFingerprint`(Iris-EX, `BotOptions` 와 같은 뜻. `tlsFingerprint` 는 `https://` endpoint 에서만).
보통은 직접 만들지 않고 `bot.api` / `context.api` 를 씁니다.

### 보내기

| 메서드 | 설명 |
| --- | --- |
| `reply(roomId, message, threadId?, options?)` | 텍스트 |
| `replyMedia(roomId, files, threadId?, options?)` | 이미지 (실패한 항목은 건너뜀) |
| `replyImageUrl(roomId, url, threadId?, options?)` / `replyImageUrls(roomId, urls, threadId?, options?)` | 주소의 이미지 (하나라도 실패하면 예외) |
| `replyFile(roomId, file, kind = 'media', threadId?, options?)` | 동영상·음성·파일 |

#### 보낸 결과 확인 (Iris-EX)

`/reply` 응답("Enqueued")은 큐에 넣었다는 뜻일 뿐입니다. `options`(`IrisReplyOptions`)로 실제로 방에 나갔는지 기다릴 수 있습니다.

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `confirm` | `false` | `true` 면 `/reply` 응답의 `ex_request_id` 로 `GET /ex/reply/{id}` 를 조회. `false` 면 이전과 같이 `/reply` 응답을 그대로 돌려줌 |
| `timeoutMs` | `15000` | 확인을 기다리는 최대 시간 (ms) |
| `pollIntervalMs` | `500` | 조회 간격 (ms, 최소 100) |
| `throwOnTimeout` | `true` | `false` 면 시간 초과를 던지지 않고 `confirmed: 'timeout'` 으로 돌려줌 |

결과(`IrisReplyResult`)는 `/reply` 응답에 `confirmed` 를 더한 객체입니다.

| 상황 | 결과 |
| --- | --- |
| `delivered` | `{ ...res, confirmed: 'delivered', logId, replyStatus }` (`logId` 는 보낸 메시지 ID, 없으면 `null`) |
| `failed` | `IrisReplyError`(`state: 'failed'`, `reason`) 를 던짐 |
| 서버가 `timeout` 이라 하거나 `timeoutMs` 안에 `pending` 이 끝나지 않음 | `IrisReplyError`(`state: 'timeout'`) 를 던짐. `throwOnTimeout: false` 면 `{ ...res, confirmed: 'timeout', replyStatus }`. **나중에 `delivered`(`late: true`)가 될 수 있음** |
| `ex_request_id` 가 없음 (upstream Iris, 구버전 Iris-EX) | `{ ...res, confirmed: 'unsupported' }` (조회하지 않음) |
| `GET /ex/reply/{id}` 가 404 (데몬이 다시 뜸, 기록이 지워짐) | `{ ...res, confirmed: 'unknown' }` |
| `GET /ex/reply/{id}` 의 401·그 밖의 오류 | `IrisApiError` 를 그대로 던짐 |

`replyMedia` 가 보낼 항목이 하나도 없어 보내지 않으면 이전과 같이 `undefined` 입니다.

### 조회

| 메서드 | 반환 |
| --- | --- |
| `getRooms(limit?)` | `IrisRoomSummary[]` 최근 방 |
| `getRoom(roomId)` | `IrisRoomInfo \| null` |
| `getRoomName(roomId)` | `string \| null` |
| `getRoomMembers(roomId, { refresh? })` | `IrisMember[]` (봇 제외, 캐시) |
| `getRoomMember(roomId, userId, { refresh? })` | `IrisMember \| null` |
| `invalidateRoomMembers(roomId?)` | 멤버 캐시 비우기 |
| `getRoomLinks(roomId)` | `IrisRoomLink \| null` 오픈채팅 링크 |
| `getUser(userId)` | `IrisUserProfile \| null` |
| `getUserName(userId)` | `string \| null` |
| `resolveUserName(userId, roomId?, { refresh? })` | 캐시 → `/user/name` → 방 멤버 → DB 순으로 찾은 이름 |
| `getChat(logId)` | `IrisChatFrame \| null` |
| `getAdjacentChat(logId, 'prev' \| 'next', n = 1)` | `IrisChatFrame \| null` |
| `getChatMessages(roomId, options)` | `IrisChatMessagesPage` (`limit`, `before`, `after`, `around`, `userId`, `types`, `fromCreatedAt`, `toCreatedAt`) |
| `getDeletedChat(logId)` | `IrisDeletedChat \| null` |
| `getReactions(logId)` | `IrisReaction[]` |
| `search(query, options)` | `IrisSearchHit[]` (`limit`, `room`, `userId`, `types`, `fromCreatedAt`, `toCreatedAt`) |
| `query(sql, bind?)` | `any[]` 카카오톡 DB 조회. 암호화된 열을 평문으로 받으려면 `enc`(또는 `v`, `user_id`) 열을 함께 SELECT |
| `queryMany([{ query, bind? }])` | `any[][]` |
| `decrypt(enc, b64Ciphertext, userId?)` | `string \| null` |
| `getInfo()` / `getConfig()` | Iris 설정 (`IrisServerConfig`) |
| `getAot()` | 봇 계정 토큰 정보 |
| `getProcessStatus()` | Iris 데몬 상태 |
| `getServerInfo()` | `IrisServerInfo \| null` Iris-EX 의 `/ex/info`. 없는 서버(404, 토큰 없이 받은 401, 2xx 인데 다른 모양의 응답)면 `null`, 그 밖의 오류(보낸 토큰이 거절된 401 포함)는 예외 |
| `getSendHealth()` | `IrisSendHealth` 보내는 길(텍스트·미디어) 상태. 하나라도 `degraded` 면 `status: 'degraded'`. `/ex/info` 나 그 안의 `send` 가 없으면 `{ supported: false, status: 'unknown', text: null, media: null, send: null }`. 오류는 `getServerInfo()` 와 같음 |
| `getReplyStatus(id)` | `IrisReplyStatus \| null` Iris-EX 의 `GET /ex/reply/{id}` (`id` 는 `ex_request_id`). 모르는 ID(404)면 `null` |

### 관리 (주의)

| 메서드 | 설명 |
| --- | --- |
| `setConfig(name, value)` | Iris 설정 변경. `name`: `endpoint`, `botname`, `dbrate`, `sendrate`, `botport`, `types`, `extension`, `systemevents` |
| `processCommand('stop' \| 'restart')` | Iris 데몬 제어. `stop` 하면 기기에서 직접 다시 켜야 함 |
| `deleteChatLogs(days)` | `days` 일보다 오래된 로그를 **영구 삭제**. `{ deleted, cutoffDays, raw }` |

### IrisApiError

Iris 가 2xx 가 아닌 응답이나 `{ success: false }` 를 돌려주면 던집니다.
`status: number`, `endpoint: string`, `body?: any`, `message`.

Iris-EX 가 토큰을 받지 못했거나 거절하면 `status` 가 401 이고 메시지는 `Iris token missing …` / `Iris token rejected …` 입니다.
WebSocket 연결이 401 로 거절되면 같은 메시지의 `IrisAuthError`(`status: 401`)가 로그에 남고,
`connectionOptions.maxReconnectAttempts` 를 넘기면 `bot.run()` 이 이 오류로 끝납니다.

### IrisReplyError

`{ confirm: true }` 로 보낸 답장이 나가지 않았을 때 던집니다. `state: 'failed' | 'timeout'`, `reason: string | null`(Iris-EX 의 `error`),
`requestId: string`(`ex_request_id`), `replyStatus: IrisReplyStatus | null`(마지막으로 받은 `GET /ex/reply/{id}` 응답).
`timeout` 은 나중에 나갈 수도 있으므로, 다시 보내기 전에 `getReplyStatus(requestId)` 로 확인하는 것이 안전합니다.

---

## KakaoLink

별칭: `IrisLink`. 예외 별칭: `IrisLinkException` 등.

```typescript
new KakaoLink(irisUrl: string, defaultAppKey?: string, defaultOrigin?: string,
              irisOptions?: IrisEndpointOptions) // irisUrl: 'IP:PORT' | 'https://IP:PORT', irisOptions: { token?, tlsFingerprint? } (Iris-EX)
link.init(): Promise<void>
link.send(receiverName, templateId, templateArgs, appKey?, origin?, searchExact = true,
          searchFrom: 'ALL' | 'FRIENDS' | 'CHATROOMS' = 'ALL',
          searchRoomType: 'ALL' | 'OpenMultiChat' | 'MultiChat' | 'DirectChat' = 'ALL'): Promise<void>
```

예외: `KakaoLinkException`(기본), `KakaoLinkReceiverNotFoundException`, `KakaoLinkLoginException`,
`KakaoLink2FAException`, `KakaoLinkSendException`. 사용법은 [메시지·미디어](./messages-and-media.md#카카오링크).

---

## 데코레이터

자세한 설명은 [컨트롤러와 데코레이터](./controllers-and-decorators.md).

| 종류 | 이름 |
| --- | --- |
| 클래스: 컨트롤러 | `MessageController`, `NewMemberController`, `DeleteMemberController`, `FeedController`, `UnknownController`, `ErrorController`, `ChatController`(= `Controller`), `BatchController`, `BootstrapController` |
| 클래스: 기타 | `Prefix(prefix)`, `AllowedRoom(roomIds)`, `AllowOwnMessage` |
| 메서드: 명령어 | `BotCommand(commands, description \| { description?, category? })`, `HelpCommand(commands)`, `Command`, `MethodPrefix(prefix)` |
| 메서드: 조건 | `HasParam`, `IsReply`, `IsAdmin`, `IsNotBanned`, `HasRole(roles \| fn, label \| onDenied?, onDenied?)`, `Throttle(maxCalls, windowMs, onLimited?)`, `AllowedRoom(roomIds)`, `AllowOwnMessage` |
| 메서드: 메시지 종류 | `OnMessage`, `OnNormalMessage`, `OnPhotoMessage`, `OnVideoMessage`, `OnAudioMessage`, `OnEmoticonMessage`, `OnMapMessage`, `OnProfileMessage`, `OnFileMessage`, `OnReplyMessage`, `OnMultiPhotoMessage`, `OnNewMultiPhotoMessage`, `OnImageMessage` |
| 메서드: 피드 | `OnFeedMessage`, `OnInviteUserFeed`, `OnLeaveUserFeed`, `OnOpenChatJoinUserFeed`, `OnOpenChatKickedUserFeed`, `OnPromoteManagerFeed`, `OnDemoteManagerFeed`, `OnDeleteMessageFeed`, `OnAdminDeleteMessageFeed`, `OnHandOverHostFeed`, `OnHideMessageFeed` |
| 메서드: 배치 | `Bootstrap(priority = 0)`, `Schedule(intervalMs \| cron, scheduleId?)`, `ScheduleMessage(key)` |

함수형 래퍼: `decorators.{hasParam, isReply, isAdmin, isNotBanned}` 와 단독 함수 `hasParam`, `isReply`,
`isAdmin`, `isNotBanned` — `(handler) => handler`.

도우미 함수:

| 이름 | 설명 |
| --- | --- |
| `getRegisteredCommands(): Map<string, any>` | 명령어 → 등록 정보 |
| `getRegisteredControllers(): Map<string, any[]>` | 이벤트 → 컨트롤러 클래스 |
| `getBatchControllers()`, `getBootstrapControllers()` | 배치·시작 컨트롤러 클래스 |
| `getScheduleMethods(controller)`, `getScheduleMessageMethods(controller)`, `getBootstrapMethods(controller)` | 인스턴스에서 해당 메서드 목록 |
| `clearUserThrottle(userId)`, `clearAllThrottle()` | `@Throttle` 기록 지우기 |
| `scheduleMessage(id, roomId, message, scheduledTime, metadata?)` | 예약 메시지 (`BatchScheduler.scheduleMessage` 와 같음) |
| `addContextToSchedule(scheduleId, context)` | 작업에 메시지 모으기 (`BatchScheduler.getInstance().addContextToSchedule()` 와 같음) |
| `setBannedUsers(ids)`, `addBannedUser(id)`, `removeBannedUser(id): boolean`, `getBannedUsers(): string[]` | `@IsNotBanned` 차단 목록 (기본 빈 목록 = 아무도 막지 않음) |
| `setBanChecker(fn \| null)` | `(userId, context) => boolean \| Promise<boolean>` 로 차단 여부 직접 판단 |
| `isUserBanned(userId, context): Promise<boolean>`, `parseBannedUsers(text): string[]` | 차단 여부 확인 / 쉼표 구분 문자열 → ID 목록 |
| `debugDecoratorMetadata(controller)`, `debugRoomRestrictions(method, controllerClass?)` | 디버그 출력 |

---

## BatchScheduler

싱글톤: `BatchScheduler.getInstance()`. 사용법은 [배치·스케줄](./batch-and-schedule.md).

| 메서드 | 설명 |
| --- | --- |
| `registerScheduleTask(id, intervalMs, handler)` | 간격 작업 |
| `registerCronTask(id, cron, handler)` | cron 작업 (정해진 시각마다 실행, 모은 메시지가 없으면 빈 배열) |
| `addContextToSchedule(id, context)` | 작업에 메시지 모으기 |
| `scheduleMessage(id, roomId, message, time, metadata?)` | 예약 메시지 |
| `cancelScheduledMessage(id): boolean` | 예약 취소 |
| `registerBootstrapHandler(handler, priority = 0)` | 시작 작업 (작은 숫자 먼저, 같으면 등록 순서) |
| `runBootstrap()` | 시작 작업 실행 (`bot.run()` 이 호출) |
| `start()` / `stop()` | 시작·중지 (`bot.run()` / `bot.stop()` 이 호출) |
| `enableScheduleTask(id)` / `disableScheduleTask(id)` / `removeScheduleTask(id)` | 작업 관리 |
| `onScheduledMessage(listener)` | 예약 메시지 발생 시 호출 |
| `getScheduleTaskStatus(id)`, `getAllScheduleTaskStatus()` | `ScheduleTask` |
| `getScheduledMessageStatus(id)`, `getAllScheduledMessageStatus()` | `ScheduledMessage` |

타입: `ScheduledMessage { id, roomId, message, scheduledTime, isProcessed, metadata? }`,
`ScheduleTask { id, interval?, cronExpression?, handler, lastRun, contexts, isActive, isRunning? }`,
`BootstrapHandler { handler, priority }`.

---

## MultiConnectionManager · AsyncMessageQueue

보통은 `Bot` 옵션으로 쓰고 직접 만들 일은 없습니다. [다중 연결·메시지 큐](./multi-connection.md).

- `MultiConnectionManager(logger, options)`: `addConnection(s)`, `connectAll()`, `getApi(id?)`, `getBotId(id?)`,
  `getConnectionStates()`, `getStats()`, `closeConnection(id)`, `restartConnection(id)`, `close()`
- `AsyncMessageQueue(logger, options)`: `setMessageHandler(fn)`, `enqueue(data, connectionId, priority = 0)`,
  `start()`, `stop()`, `getStats()`, `clear()`

---

## 유틸리티

### Logger

```typescript
new Logger(context = 'App', { saveChatLogs?, logLevel? })
logger.error(message, error?, meta?) / warn(message, meta?) / info(...) / debug(...)
```

콘솔과 `./logs/app.log`, `./logs/error.log` 에 기록합니다. `defaultLogger` 는 `new Logger('IrisBot')`.
`LogLevel` 타입: `'error' | 'warn' | 'info' | 'debug'`.

### Config

환경 변수 읽기 도우미(싱글톤). `IRIS_URL` 이 없으면 `getInstance()` 가 예외를 던집니다.

```ts
import { Config } from '@delivery-junior/node-iris';

const config = Config.getInstance();
config.irisUrl;     // IRIS_URL
config.irisToken;   // IRIS_TOKEN (string | undefined) → BotOptions.token
config.irisTlsFingerprint; // IRIS_TLS_FINGERPRINT (string | undefined) → BotOptions.tlsFingerprint
config.maxWorkers;  // MAX_WORKERS (number | undefined)
config.bannedUsers; // BANNED_USERS (쉼표 구분 → string[]). @IsNotBanned 는 Bot 이 이 값을 읽어 씁니다
config.get('irisUrl'); config.getAll(); config.update('irisUrl', '127.0.0.1:3000');
```

### EventEmitter

`Bot` 내부에서 쓰는 이벤트 처리기. `new EventEmitter({ maxWorkers?, parallelExecution?, timeout? })`,
`on`, `off`, `once`, `emit(event, args[])`, `emitAsync(event, args[])`, `removeAllListeners`, `listenerCount`,
`listeners`, `eventNames`. 핸들러 예외는 `error` 이벤트(`ErrorContext`)로 전달됩니다.

### parseIrisJson(text)

큰 정수를 잃지 않는 JSON 파서. 안전 범위를 넘는 정수는 문자열로 돌려줍니다.

### 상수

`version`(이 패키지 버전), `irispy_client_version`(기준 irispy-client 버전), `MESSAGE_TYPE_FLAG`(16384),
`baseMessageType(type)`.

---

## 메시지 타입 헬퍼

`Message.msg` 값을 받아 판별하는 함수:
`isStringMessage`, `isFeedMessage`, `isInviteUserFeed`, `isLeaveUserFeed`, `isOpenChatJoinUserFeed`,
`isOpenChatKickedUserFeed`, `isOpenChatPromoteManagerFeed`, `isOpenChatDemoteManagerFeed`,
`isDeleteMessageFeed`, `isOpenChatHandOverHostFeed`, `isOpenChatHideMessageFeed`,
`isOpenChatAdminDeleteMessageFeed`, `isTalkBoardFeed`, `getFeedLogMessage`.

```ts
import { ChatContext, isInviteUserFeed } from '@delivery-junior/node-iris';

function onFeed(context: ChatContext) {
  const msg = context.message.msg;
  if (isInviteUserFeed(msg)) {
    console.log(msg.inviter.nickName, '→', msg.members.map((m) => m.nickName));
  }
}
```

---

## 타입

| 분류 | 타입 |
| --- | --- |
| Bot | `BotOptions`, `EventHandler`, `ErrorHandler` |
| 연결·큐 | `ConnectionConfig`, `ConnectionState`, `MultiConnectionManagerOptions`, `ConnectionManagerOptions`, `QueuedMessage`, `MessageQueueOptions`, `MessageQueueStats`, `ApiResolver`, `BotIdResolver` |
| 스케줄 | `ScheduledMessage`, `ScheduleTask`, `BootstrapHandler` |
| 모델 | `IrisRawData`, `IrisRequest`, `IrisExtension`, `VField`, `ChatFrameLike`, `ChatContextFrameOptions` |
| 피드 | `FeedUser`, `FeedType`, `InviteUserFeedType`, `LeaveUserFeedType`, `OpenChatJoinUserFeedType`, `OpenChatKickedUserType`, `OpenChatPromoteManagerType`, `OpenChatDemoteManagerType`, `DeleteMessageType`, `OpenChatHandOverHostType`, `OpenChatAdminDeleteMessageType`, `OpenChatHideMessageType`, `TalkBoardFeedType`, `GenericFeedType`, `ParsedMessageType` |
| Iris API | `IIrisAPI`, `IrisAPIOptions`, `IrisEndpointOptions`, `IrisServerInfo`, `IrisServerConfig`, `IrisConfigName`, `IrisConfigRequest`, `IrisQueryRequest`, `IrisRoomSummary`, `IrisRoomInfo`, `IrisRoomLink`, `IrisMember`, `IrisUserProfile`, `IrisChatFrame`, `IrisChatMessagesOptions`, `IrisChatMessagesPage`, `IrisDeletedChat`, `IrisReaction`, `IrisSearchOptions`, `IrisSearchHit`, `ResolveUserNameOptions` |
| 보낸 결과 확인 | `IrisReplyOptions`, `IrisReplyResult`, `IrisReplyConfirmation`, `IrisReplyStatus`, `IrisReplyState`, `IrisSendHealth`, `IrisSendInfo`, `IrisSendPathInfo` |
| 미디어 | `IrisMediaData`, `IrisMediaInput`, `IrisNamedImage`, `IrisFileInput`, `IrisFileKind` |
| 기타 | `EventEmitterOptions`, `LogLevel` |
