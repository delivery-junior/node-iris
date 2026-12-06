# 로드맵 (2027-12 까지)

메인테이너 한 명이 여유 시간에 운영하는 프로젝트라 날짜는 약속하지 않습니다. 순서는 우선순위입니다.

## 할 것

1. **1.x 유지보수** — Iris·카카오톡 변경에 맞춘 버그 수정, 보안 수정([SECURITY.md](./SECURITY.md) 기한), Dependabot 의존성 업데이트.
2. **테스트 범위 유지** — 줄(문장) 커버리지 80% 기준은 이미 넘었고 CI 가 강제합니다(80% 미만이면 실패, Codecov 에 기록).
   이 기준을 계속 지키면서 커버리지를 100% 가까이 유지하는 것이 목표입니다. 새 코드와 버그 수정에는 테스트를 함께 넣고
   ([CONTRIBUTING.md](./CONTRIBUTING.md#테스트-정책)), 분기·함수 커버리지에서 빠진 곳을 채웁니다.
3. **입력 검증 강화** — 웹훅 본문과 Iris 응답의 형태 검사를 늘리고, 잘못된 값은 거절·로그합니다.
4. **문서** — 한국어 문서를 최신으로 유지하고, 핵심 문서(시작하기·API 레퍼런스)의 영어 요약을 늘립니다.
5. **Node.js 지원 범위** — Node.js 릴리스 일정에 맞춰 지원 종료된 버전을 `engines`·CI 에서 뺍니다(메이저 버전에서만).

## 하지 않을 것

- Iris 자체(안드로이드 쪽 브리지) 개발이나 카카오톡 클라이언트 변조 — node-iris 는 Iris API 의 클라이언트만 다룹니다.
- 카카오 공식 API·약관을 우회하는 기능(스팸 발송, 대량 계정 자동화 등).
- 공개 API 를 이유 없이 깨는 변경 — 호환성을 깨는 변경은 메이저 버전에서만, CHANGELOG 의 "동작 변경" 과 옮기는 방법을 함께 적습니다.
- 다른 언어 런타임(Deno·Bun 전용 기능 등)의 공식 지원.

---

**English summary** (through 2027-12, no fixed dates): maintain 1.x (bug/security fixes, dependency updates); keep
the CI-enforced minimum of 80% line/statement coverage (already exceeded) and aim to keep coverage near 100%; strengthen validation of webhook bodies and Iris
responses; keep docs current and add English summaries. **Not planned**: developing Iris itself, features that
bypass Kakao's terms (spam, mass automation), breaking the public API outside a major release, official non-Node runtimes.
