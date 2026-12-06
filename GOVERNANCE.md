# 운영 방식 (Governance)

node-iris 는 **메인테이너 한 명**이 운영하는 프로젝트입니다. 이 문서는 결정 방식, 역할, 그리고 메인테이너가
활동할 수 없을 때 어떻게 되는지를 사실대로 적습니다.

## 역할

| 역할 | 누구 | 하는 일 |
|---|---|---|
| 메인테이너 | [@delivery-jr](https://github.com/delivery-jr) (딜리버리 막내) — 현재 유일 | 이슈·PR 검토와 병합, 릴리스(태그·GitHub 릴리스 → npm 자동 배포), 보안 제보 처리([SECURITY.md](./SECURITY.md)), 의존성·CI 관리, 행동 강령 집행 |
| 기여자 | 이슈·PR 을 올리는 누구나 | [CONTRIBUTING.md](./CONTRIBUTING.md) 의 기준(테스트, 문서, DCO 서명)을 따름 |
| 자동화 | Dependabot, GitHub Actions(CI·CodeQL·Scorecard), Codacy | 의존성 업데이트 PR, 테스트·정적 분석. 사람의 검토를 대신하지 않음 |

GitHub 조직 `delivery-junior` 의 소유자(owner)와 npm 스코프 `@delivery-junior` 의 관리자는 모두 메인테이너 한 명입니다.

## 결정 방식

- 모든 변경은 `main` 에 대한 풀 리퀘스트로 들어갑니다(메인테이너 자신의 변경 포함). `main` 은 브랜치 규칙으로 보호되어
  CI(Node 22·24·26)와 CodeQL 이 통과해야 병합됩니다.
- 기능 추가·동작 변경·호환성을 깨는 변경은 메인테이너가 결정합니다. 큰 변경은 먼저 이슈로 제안해 주세요.
  메인테이너는 결정 이유를 이슈·PR 에 남깁니다.
- 버전은 [유의적 버전](https://semver.org/lang/ko/)을 따르고, 변경 내역은 [CHANGELOG.md](./CHANGELOG.md)와 GitHub 릴리스에 적습니다.
- 메인테이너가 한 명이므로 현재는 **다른 사람의 코드 리뷰 없이** 병합되는 변경이 있습니다. 대신 CI·CodeQL·Codacy 자동 검사와
  [CONTRIBUTING.md](./CONTRIBUTING.md#코드-리뷰-기준) 의 리뷰 기준을 적용합니다.

## 메인테이너가 활동할 수 없을 때 (연속성)

**현재 상태(사실)**: 메인테이너(@delivery-jr) 외에 두 번째 메인테이너 계정 @delivery-jr-automate 가 있습니다.
이 계정은 회사 대표와 유지보수 팀이 함께 쓰며, GitHub 조직 `delivery-junior` 소유자(owner)와 이 저장소 관리자(admin) 권한,
npm 패키지 쓰기(read-write) 권한을 가지고 있습니다. 그래서 메인테이너가 갑자기 활동할 수 없게 되어도
PR 병합·릴리스(GitHub 릴리스 → npm Trusted Publishing)·보안 제보 처리를 이어 갈 수 있습니다.

그 밖에 사용자가 할 수 있는 일:

- 코드는 MIT 라이선스이고 저장소·npm 배포본은 공개되어 있으므로, 누구나 포크해서 이어 갈 수 있습니다.
- npm 배포본은 소스 태그에서 똑같이 다시 빌드됩니다(재현 가능한 빌드, [SECURITY.md](./SECURITY.md#배포본-검증)).
- 메인테이너가 응답하지 않으면(이슈·보안 제보에 30일 넘게 답이 없으면) 이슈에 그 사실을 남겨 다른 사용자가 알 수 있게 해 주세요.

권한을 가진 사람이나 계정이 바뀌면 이 문서에 이름과 권한을 적습니다.

## 이 문서 바꾸기

운영 방식 변경도 PR 로 하며, CHANGELOG 에 적습니다.

---

**English summary**: node-iris has one primary maintainer, @delivery-jr, who reviews and merges all pull requests,
cuts releases, handles security reports and enforces the [Code of Conduct](./CODE_OF_CONDUCT.md). Every change
(including the maintainer's own) goes through a pull request that must pass CI and CodeQL. A second maintainer account,
@delivery-jr-automate, shared by the company CEO and the maintenance team, has GitHub org owner + repo admin access
and npm read-write access to the package, so work can continue if the primary maintainer is unavailable.
The code is MIT-licensed and releases are reproducible, so the project can also be forked.
