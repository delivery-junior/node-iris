# 기여하기

이슈와 풀 리퀘스트를 환영합니다.

## 개발 환경

- Node.js 22.13 이상, [pnpm](https://pnpm.io) 11 (`corepack enable` 이면 `packageManager` 에 적힌 버전을 씁니다)

```bash
pnpm install
pnpm run typecheck          # 타입 검사
pnpm run build              # dist 생성
pnpm test                   # 테스트 (네트워크 사용 안 함)
pnpm run typecheck:examples # examples/ 컴파일 확인
pnpm run check:docs         # README·docs 의 ```ts 코드 블록 컴파일 확인 (build 후)
```

## 풀 리퀘스트

- 한 PR 에는 한 가지 변경만 담아 주세요.
- 동작을 바꾸면 테스트(`test/`)와 문서(`README.md`, `docs/`), `CHANGELOG.md` 를 함께 고쳐 주세요.
- 문서의 ```ts 코드 블록은 실제로 컴파일되어야 합니다. 시그니처 설명처럼 컴파일할 수 없는 블록은 ```typescript 로 적습니다.
- 실제 방 ID, 사용자 ID, 닉네임, 대화 내용, IP 주소, 토큰을 코드·테스트·이슈에 올리지 마세요. `127.0.0.1:3000`, `<room-id>` 같은 자리표시자를 쓰세요.
- 테스트와 예제는 실제 Iris 에 연결하지 않아야 합니다.

## 버그 제보

Node.js·node-iris·Iris 버전, 재현 코드, 기대한 동작과 실제 동작을 적어 주세요.
`logLevel: 'debug'` 로그를 붙일 때는 방 이름·닉네임·메시지를 지워 주세요.

보안 문제는 공개 이슈 대신 [SECURITY.md](./SECURITY.md) 의 방법으로 알려 주세요.
