# 키즈카페인 (KidsCaffeine)

아이는 신나게, 부모는 카페인 충전 — 온 가족이 같이 노는 온라인 3D 키즈카페 메타버스. https://kidscaffeine.vercel.app

- 정적 웹앱(Three.js), 빌드 과정 없음 — `index.html`을 그대로 배포
- 글꼴: Pretendard 서브셋(KidsSans, SIL OFL 1.1) — `fonts/PRETENDARD-LICENSE.txt`
- 이미지: Gemini로 생성한 벽화·포스터 (`img/`)

## 같이 놀기 (실시간 멀티플레이)

- 지점(방) 하나에 최대 100가족, 꽉 차면 다음 지점으로 자동 배정 — `?b=2`(지점), `?r=코드`(우리끼리 방)
- 각 기기는 자기 가족 상태만 보내고, 다른 가족은 받은 대로 그림(조금 늦게 부드럽게 보간)
- 같은 지점의 모든 가족이 화면에 보임 — 가까운 가족(휴대폰 8 · PC 14가족)은 표정·동작까지 그대로, 나머지는 한 번에 그리는 가벼운 캐릭터(인스턴싱)로
- 진짜 가족이 들어오면 그만큼 가상(NPC) 가족이 화면 밖에서부터 집에 감
- 말풍선 채팅: 40자, 욕설·링크·전화번호 차단, 가족별 "말 가리기"

### 연결 방식
1. **중계 서버(`relay/`, Cloudflare Workers + Durable Objects)** — 100가족용 기본 연결
   - 지점마다 Durable Object 하나, 가까운 가족(45m 안 8~16가족)에게는 움직임 전체를 바로, 나머지 가족은 2초마다 식구 위치·방향·자세를 작게 묶어서
   - 말풍선은 30m 안 가족에게 바로 전달
   - 주소: `wss://kidscaffeine-relay.kail525k.workers.dev` (Cloudflare Workers Builds가 이 저장소의 `relay/`를 main에 푸시할 때마다 자동 배포)
2. **Supabase Realtime**(`welev-games` 프로젝트) — 중계 서버 주소가 없거나 연결이 안 될 때
   - 무료 한도(초당 100건)를 넘지 않게 사람이 많아지면 보내는 간격을 늘림
3. **Claude 아티팩트 안** — Claude `room` 기능(같은 아티팩트를 연 사람끼리)
