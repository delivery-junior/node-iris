# 예제 둘러보기

[`examples/`](../examples) 폴더의 예제는 모두 이 패키지를 `@delivery-junior/node-iris` 로 불러오며,
`npm run typecheck:examples` 로 컴파일을 확인합니다. Iris 주소 등은 환경 변수로 받고, 기본값은
`127.0.0.1:3000` 입니다.

예제를 직접 실행하려면 이 저장소에서:

```bash
npm install          # 또는 pnpm install
npm run build
npx ts-node -r tsconfig-paths/register -P examples/tsconfig.json examples/basic-bot.ts
```

(자신의 프로젝트에 복사해서 쓸 때는 `npm i @delivery-junior/node-iris` 후 그대로 실행하면 됩니다.)

| 파일 | 내용 |
| --- | --- |
| [`basic-bot.ts`](../examples/basic-bot.ts) | 데코레이터 없이 `bot.on()` 만으로 만든 봇. `command`/`param` 사용, 입·퇴장 인사, 사진 감지, `error` 이벤트, 종료 처리 |
| [`controller-bot.ts`](../examples/controller-bot.ts) | 권장 방식. `@Prefix`, `@BotCommand`, `@HasParam`, `@HasRole`(거부 콜백), `@IsReply` + `getSource()`, `@Throttle`, `@HelpCommand`, `@OnMessage` + `@AllowOwnMessage`, `@OnImageMessage`, 입장 컨트롤러, 피드 컨트롤러, `registerControllers` |
| [`batch-bot.ts`](../examples/batch-bot.ts) | `@Bootstrap` 우선순위, `@Schedule` 로 모은 메시지 요약, `scheduleMessage` + `@ScheduleMessage` 로 알림 예약 |
| [`multi-connection-bot.ts`](../examples/multi-connection-bot.ts) | 두 번째 Iris 연결, 재연결·큐 옵션, `getConnectionStats()`/`getQueueStats()`, `context.connectionId` |
| [`kakaolink-example.ts`](../examples/kakaolink-example.ts) | `KakaoLink` 로 템플릿 메시지 보내기와 예외 처리 |

## 읽는 순서

1. `basic-bot.ts` 로 이벤트와 `ChatContext` 를 익힙니다.
2. `controller-bot.ts` 에서 데코레이터 순서(조건은 아래, 등록은 위)를 확인합니다.
3. 필요에 따라 `batch-bot.ts`, `multi-connection-bot.ts`, `kakaolink-example.ts`.

## 주의

- `controller-bot.ts` 의 `!고양이` 는 예시 주소(`https://example.com/cat.jpg`)를 쓰므로 실제 이미지 주소로 바꾸세요.
- `batch-bot.ts` 는 시작할 때 `NOTICE_ROOM_ID` 방에 메시지를 보냅니다. 실제 방 ID 를 넣거나 해당 메서드를 지우세요.
