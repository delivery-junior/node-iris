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
pnpm run lint               # ESLint (오류가 있으면 실패)
pnpm run check:docs         # README·docs 의 ```ts 코드 블록 컴파일 확인 (build 후)
pnpm run format:check       # Prettier 형식 검사 (pnpm run format 으로 고침)
pnpm run coverage           # 테스트 + 커버리지 (build 후, src/ 기준 줄·분기·함수 %, lcov.info 생성, 줄 80% 미만이면 실패)
```

CI([`ci.yml`](./.github/workflows/ci.yml))가 풀 리퀘스트마다 Node 22·24·26 에서 위 명령을 모두 실행합니다.
`main` 에는 CI 와 CodeQL 이 통과하고 코드 오너([CODEOWNERS](./.github/CODEOWNERS))의 승인을 받은 풀 리퀘스트만 들어갑니다.

## 코드 기준

- 코딩 스타일은 **[typescript-eslint `recommended`](https://typescript-eslint.io/users/configs#recommended) 규칙 + [Prettier](https://prettier.io/docs/en/rationale) 형식**입니다
  (예외는 [`eslint.config.js`](./eslint.config.js), 형식 옵션은 [`.prettierrc`](./.prettierrc)). CI 가 `lint`·`format:check` 로 강제합니다.
- TypeScript `strict` 모드(`tsconfig.json`)로 타입 오류 없이 컴파일되어야 합니다.
- 공개 API(패키지 루트 export)를 바꾸면 [`docs/api-reference.md`](./docs/api-reference.md) 도 고쳐 주세요.
- 새 런타임 의존성은 꼭 필요할 때만 추가합니다.

## 테스트 정책

- **새 기능이나 동작 변경에는 그 동작을 확인하는 테스트를 같은 PR 에 추가합니다.** 버그 수정에는 그 버그를 재현하는 테스트를 넣어 주세요.
- 테스트는 Node 내장 `node:test` 로 `test/*.test.ts` 에 씁니다. 메시지·명령어·ID 파싱처럼 입력이 다양한 코드는
  [fast-check](https://fast-check.dev) 속성 기반 테스트([`test/property.test.ts`](./test/property.test.ts))에 불변식을 추가해 주세요.
- 테스트가 없는 기능 PR 은 테스트가 추가될 때까지 병합하지 않습니다.

## DCO (Developer Certificate of Origin)

기여한 코드를 이 프로젝트의 MIT 라이선스로 낼 권리가 있다는 뜻으로, 커밋마다
[DCO 1.1](https://developercertificate.org/) 에 동의하는 `Signed-off-by` 줄을 붙여 주세요.

```bash
git commit -s -m "fix: ..."   # → Signed-off-by: 이름 <이메일>
```

Dependabot 같은 자동화 PR 에는 적용하지 않습니다. 현재 CI 에서 자동 검사하지는 않고, 병합 전에 메인테이너가 확인합니다.

## 풀 리퀘스트

- `main` 에서 브랜치를 만들어 GitHub 풀 리퀘스트로 보내 주세요. 병합은 squash 로 합니다.
- 한 PR 에는 한 가지 변경만 담아 주세요.
- 동작을 바꾸면 테스트(`test/`)와 문서(`README.md`, `docs/`), `CHANGELOG.md` 를 함께 고쳐 주세요.
- 문서의 ```ts 코드 블록은 실제로 컴파일되어야 합니다. 시그니처 설명처럼 컴파일할 수 없는 블록은 ```typescript 로 적습니다.
- 실제 방 ID, 사용자 ID, 닉네임, 대화 내용, IP 주소, 토큰을 코드·테스트·이슈에 올리지 마세요. `127.0.0.1:3000`, `<room-id>` 같은 자리표시자를 쓰세요.
- 테스트와 예제는 실제 Iris 에 연결하지 않아야 합니다.

## 코드 리뷰 기준

모든 변경(메인테이너 자신의 것 포함)은 PR 로 들어가며, 병합 전에 아래를 확인합니다.
모든 PR 은 CODEOWNERS(@delivery-jr, @delivery-jr-automate) 승인 1건이 있어야 병합됩니다(마지막 push 뒤의 승인, 리뷰 스레드 모두 해결,
관리자도 예외 없음). 메인테이너 자신의 PR 은 보통 @delivery-jr-automate 의 **AI 자동 검토**로 승인되며, 리뷰 본문에 AI 검토라고
표시됩니다. 사람의 독립 리뷰가 아니므로 메인테이너도 이 목록을 직접 확인합니다([GOVERNANCE.md](./GOVERNANCE.md#결정-방식)).

- CI(Node 22·24·26), CodeQL 이 통과했고 Codacy 의 새 지적이 없거나 이유가 설명되었다.
- 동작 변경·버그 수정에 테스트가 있다(테스트 정책). 커버리지가 이유 없이 떨어지지 않았다.
- 공개 API 가 바뀌었다면 `docs/api-reference.md`·`CHANGELOG.md` 가 고쳐졌고, 호환성을 깨면 메이저 버전에서만 한다.
- 외부 입력(메시지 내용, URL, 웹훅 본문)을 새로 다루면 [docs/SECURITY-ASSURANCE.md](./docs/SECURITY-ASSURANCE.md) 의 요구 사항을 지킨다.
- 실제 방 ID·닉네임·토큰·IP 같은 개인 정보가 없다. 새 런타임 의존성은 꼭 필요한지 확인했다.
- 봇이 남긴 리뷰 코멘트는 실제로 고친 뒤에만 해결(resolve) 처리한다.

## 처음 기여하기

작고 독립적인 작업에는 [`good first issue`](https://github.com/delivery-junior/node-iris/labels/good%20first%20issue) 라벨을 붙입니다.
테스트가 부족한 모듈(커버리지 보고의 낮은 파일)에 테스트를 더하는 것도 좋은 시작입니다.

## 행동 강령

이 프로젝트는 [Contributor Covenant 2.1](./CODE_OF_CONDUCT.md) 을 따릅니다. 운영 방식과 역할은 [GOVERNANCE.md](./GOVERNANCE.md) 에 있습니다.

## 버그 제보·기능 제안

[GitHub Issues](https://github.com/delivery-junior/node-iris/issues) 에 올려 주세요. 한국어·영어 모두 괜찮습니다.

Node.js·node-iris·Iris 버전, 재현 코드, 기대한 동작과 실제 동작을 적어 주세요.
`logLevel: 'debug'` 로그를 붙일 때는 방 이름·닉네임·메시지를 지워 주세요.

보안 문제는 공개 이슈 대신 [SECURITY.md](./SECURITY.md) 의 방법으로 알려 주세요.
