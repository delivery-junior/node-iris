# 보안 정책

## 지원 버전

최신 마이너 버전(현재 1.8.x)에만 보안 수정을 제공합니다.

## 취약점 제보

공개 이슈에 올리지 마세요. GitHub 저장소의
[Security → Report a vulnerability](https://github.com/delivery-junior/node-iris/security/advisories/new)
(비공개 보안 권고)로 알려 주세요. 제보 내용은 메인테이너에게만 보이며, 공개 전까지 비공개로 유지됩니다.
영향을 받는 버전, 재현 방법, 예상 영향을 적어 주시면 됩니다. 한국어·영어 모두 괜찮습니다.

## 처리 절차

- **첫 답변**: 제보를 받은 날부터 **14일 이내**(목표 7일 이내)에 확인 여부를 답변합니다.
- **수정**: 확인된 취약점 중 중간(medium) 이상 심각도는 **60일 이내**, 치명적(critical)인 것은 가능한 한 빨리 수정 버전을 배포합니다.
- **공개**: 수정 버전 배포 후 GitHub 보안 권고(GHSA)를 공개하고, 필요하면 CVE 를 요청합니다.
  [CHANGELOG](./CHANGELOG.md)와 GitHub 릴리스 노트에 고친 취약점(GHSA/CVE 번호)을 적습니다.
- 제보자가 원하면 보안 권고에 이름을 적어 감사를 표합니다.

## 배포본 검증

npm 배포본은 GitHub Actions 에서만 만들어지고(npm Trusted Publishing, 토큰 없음) 서명됩니다. 서명은 Sigstore 의
키 없는(keyless) 방식이라 오래 쓰는 비밀 키가 없고, 서명 신원은 이 저장소의 `publish.yml`·`release-assets.yml` 워크플로입니다.
검증 도구가 공개 키(npm 레지스트리 키 <https://registry.npmjs.org/-/npm/v1/keys>, Sigstore 루트)를 자동으로 받습니다.

- **npm 서명·출처 증명**: 이 패키지를 설치한 프로젝트에서 `npm audit signatures`
  (npm 레지스트리 서명과 SLSA provenance 를 확인합니다. npmjs.com 패키지 페이지의 "Provenance" 에서도 볼 수 있습니다).
- **GitHub 릴리스 첨부 파일**: 각 릴리스에 npm tarball, `.sha256`, Sigstore 번들(`.intoto.jsonl`)이 붙습니다.
  ```bash
  sha256sum -c delivery-junior-node-iris-<버전>.tgz.sha256
  gh attestation verify delivery-junior-node-iris-<버전>.tgz -R delivery-junior/node-iris   # gh 2.49 이상
  ```
- **재현 가능한 빌드**: 태그에서 다시 빌드하면 npm tarball 과 바이트 단위로 같습니다(1.8.2 에서 sha256 일치 확인).
  ```bash
  git checkout v<버전> && pnpm install --frozen-lockfile && pnpm run build && npm pack
  sha256sum delivery-junior-node-iris-<버전>.tgz   # 릴리스의 .sha256 과 비교
  ```

Git 태그 자체에는 아직 GPG/SSH 서명이 없습니다.

## 보안 요구 사항

라이브러리가 지키는 것과 사용자가 책임질 것, 위협 모델은 [docs/SECURITY-ASSURANCE.md](./docs/SECURITY-ASSURANCE.md) 에 있습니다.

## 보안 검토

수행한 보안 검토의 날짜·범위·방법·발견 사항은 [docs/SECURITY-REVIEW.md](./docs/SECURITY-REVIEW.md) 에 기록합니다(최근: 2026-12-06).

## 사용 시 주의

- Iris HTTP API 와 웹훅 모드의 웹훅 서버에는 인증이 없습니다. 인터넷에 직접 노출하지 말고 사설망·VPN·터널 안에서만 쓰세요.
- 라이브러리 로그(`./logs/`)에는 방 이름·닉네임·메시지가 남을 수 있습니다. 공유하기 전에 지워 주세요.

---

**English**: Please report vulnerabilities privately via
[GitHub private vulnerability reporting](https://github.com/delivery-junior/node-iris/security/advisories/new),
not in public issues. We acknowledge reports within 14 days, fix confirmed medium-or-higher issues within 60 days,
and publish a GitHub Security Advisory (and list the GHSA/CVE in the changelog and release notes) after the fix is released.
Security reviews are recorded in [docs/SECURITY-REVIEW.md](./docs/SECURITY-REVIEW.md) (latest: 2026-12-06).
