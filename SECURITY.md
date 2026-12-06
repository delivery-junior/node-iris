# 보안 정책

## 지원 버전

최신 마이너 버전(현재 1.8.x)에만 보안 수정을 제공합니다.

## 취약점 제보

공개 이슈에 올리지 마세요. GitHub 저장소의
[Security → Report a vulnerability](https://github.com/delivery-junior/node-iris/security/advisories/new)
(비공개 보안 권고)로 알려 주세요. 영향을 받는 버전, 재현 방법, 예상 영향을 적어 주시면 됩니다.

확인 후 가능한 빨리 답변드리고, 수정 배포 뒤에 공개합니다.

## 사용 시 주의

- Iris HTTP API 와 웹훅 모드의 웹훅 서버에는 인증이 없습니다. 인터넷에 직접 노출하지 말고 사설망·VPN·터널 안에서만 쓰세요.
- 라이브러리 로그(`./logs/`)에는 방 이름·닉네임·메시지가 남을 수 있습니다. 공유하기 전에 지워 주세요.
