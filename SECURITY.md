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

## 사용 시 주의

- Iris HTTP API 와 웹훅 모드의 웹훅 서버에는 인증이 없습니다. 인터넷에 직접 노출하지 말고 사설망·VPN·터널 안에서만 쓰세요.
- 라이브러리 로그(`./logs/`)에는 방 이름·닉네임·메시지가 남을 수 있습니다. 공유하기 전에 지워 주세요.

---

**English**: Please report vulnerabilities privately via
[GitHub private vulnerability reporting](https://github.com/delivery-junior/node-iris/security/advisories/new),
not in public issues. We acknowledge reports within 14 days, fix confirmed medium-or-higher issues within 60 days,
and publish a GitHub Security Advisory (and list the GHSA/CVE in the changelog and release notes) after the fix is released.
