# 처리율 제한(Rate Limiting) 시스템 설계

> **문제**: 1000만 명의 고객이 동시에 구매를 요청하는 API. 고객 1명당 1초에 최대 20건으로 Rate Limit을 설정하려면 어떻게 설계할 것인가?

---

## 0. 시니어 프레임 — "Rate limiting은 본질적으로 근사 문제다"

레벨이 올라갈수록 **"어떤 알고리즘이냐"는 덜 중요해지고, "분산 시스템에서 근사치를 어떻게 다루느냐"가 본질**이 된다.

- 주니어는 "정확히 20건"을 맞추려 하고, 시니어는 **"정확성에 돈을 얼마나 쓸 가치가 있나"**를 묻는다.
- 매 요청마다 중앙 Redis를 동기 호출해 강한 일관성으로 맞추면 정확하지만 — 1000만 동접에서 **Redis가 전체 처리량의 상한**이 되고, 모든 요청에 RTT가 더해진다. 보호 장치가 병목이 되는 자기모순.
- → 실무 정답은 거의 항상 **"근사를 받아들이고 2계층(Local + Global)으로 푼다"**.

---

## 1. 알고리즘 선택

### 후보 비교

| 알고리즘 | 메모리 | burst 대응 | 정확도 | 비고 |
|---|---|---|---|---|
| **토큰 버킷** | O(1) (키당 토큰 수) | 좋음(burst 평활) | — | 구현 쉽고 메모리 효율적 |
| **이동 윈도우 카운터** | O(1) (윈도우 2개) | 좋음 | 오차 ~0.003%* | 균등 분포 가정 |
| **이동 윈도우 로그** | O(요청수) | 정확 | 정확 | 타임스탬프 전부 저장 → 메모리 폭발 |
| **GCRA (redis-cell)** | O(1) (값 1개) | 매우 좋음 | 정확 | 프로덕션 인기, 경계 burst 문제 없음 |

\* "균등 분포" 가정 위에서의 수치 — 깨지는 조건은 §4 참고.

### 이동 윈도우 카운터 계산식

```
est = c_cur + c_prev × (1 - p)
```

- `c_cur` : 현재 윈도우 요청 수
- `c_prev` : 직전 윈도우 요청 수
- `p` : 현재 윈도우 경과 비율 (= 경과시간 / 윈도우크기)
- `(1 - p)` : 슬라이딩 윈도우가 직전 구간과 겹치는 비율

**숫자 예시** (한도 20/초, 윈도우 1초): 현재 초의 30% 지점에서 요청 도착.
- `c_prev = 18`, `c_cur = 6`, `p = 0.3`
- `est = 6 + 18 × (1 - 0.3) = 6 + 12.6 = 18.6` → 20 미만 → **허용**

### Sorted Set vs 카운터 — 대규모에선 카운터

- **Sorted Set**: 요청마다 타임스탬프 ZADD → 유저당 멤버가 쌓임. 1000만 명이면 메모리 폭발. 정확하지만 비싸다.
- **이동 윈도우 카운터**: 유저당 카운터 **2개**(현재/직전)만. O(1) 메모리.
- → "정확도 0.003% 오차를 내주고 메모리를 O(요청수) → O(1)로 떨어뜨리는 트레이드오프".

### 알고리즘 계산 흐름

```mermaid
flowchart TD
    A[요청 도착 시각 t] --> B[현재 윈도우 카운트 c_cur 조회]
    B --> C[직전 윈도우 카운트 c_prev 조회]
    C --> D["현재 윈도우 경과 비율 p 계산<br/>p = 경과시간 / 윈도우크기"]
    D --> E["가중 추정치 계산<br/>est = c_cur + c_prev × (1 - p)"]
    E --> F{est < 20 ?}
    F -->|"Yes (여유 있음)"| G["허용 → c_cur INCR"]
    F -->|"No (한도 초과)"| H["거부 → 429 Retry-After"]
```

---

## 2. 분산 환경 동시성 — Redis + Lua

### 원자성이 필요한 이유

```
조회(현재+직전 카운트) → 추정치 계산 → 한도 비교 → INCR
```

이 4단계가 비원자적이면, 동시 요청 2개가 같은 카운트를 읽고 둘 다 통과시키는 **race condition**이 발생. Lua는 Redis 단일 스레드에서 원자 실행되므로 이 구간을 묶는다 (INCR + EXPIRE 포함).

### 요청 흐름 (단일 중앙 Redis)

```mermaid
sequenceDiagram
    participant C as Client
    participant GW as API Gateway<br/>(Rate Limiter)
    participant R as Redis<br/>(중앙 저장소)
    participant S as Backend Service

    C->>GW: 구매 요청 (customer_id)
    GW->>R: EVAL Lua(customer_id, now)
    Note over R: 단일 스레드 원자 실행<br/>1. c_cur / c_prev 조회<br/>2. 가중 추정치 계산<br/>3. est < 20 이면 INCR + EXPIRE
    R-->>GW: {allowed, remaining}
    alt 허용
        GW->>S: 요청 전달
        S-->>C: 200 OK (X-RateLimit-Remaining)
    else 거부
        GW-->>C: 429 Too Many Requests<br/>(Retry-After)
    end
```

### 기타 운영 포인트

- **Rate Limiter 위치**: 클라이언트–서비스 사이 API Gateway / 미들웨어 (서비스별 중복 구현 방지).
- **거부 응답 규약**: `429 Too Many Requests` + `Retry-After` + `X-RateLimit-Remaining`.
- **Redis 장애 정책**:
  - `fail-open`: Redis 죽으면 전부 통과 (가용성 우선) — 보통 이쪽 + 로컬 stale 캐시 폴백.
  - `fail-close`: 전부 차단 (보호 우선) — 결제/돈 관련 경로는 부분 적용 고려.

---

## 3. Local + Global 2계층 — 정확히 어떻게 계산하나

> **로컬은 "이 노드 한 대가 본 요청"만 안다. 글로벌은 "전 노드 합산"을 안다.**
> 로컬은 빠르지만 부분만 보고, 글로벌은 전체를 보지만 느리다. 2계층은 이 둘을 어떻게 조합하느냐의 문제다.

### 모델 A — Local 사전필터 + Global 권위

모든 요청이 결국 Redis로 가지만, **명백한 초과만 로컬에서 미리 쳐낸다.**

**로컬 계산** — 자기가 처리한 `(customer, 현재 윈도우)` 카운트만 메모리에 셈. 내릴 수 있는 판단은 "나 혼자 이미 전체 한도를 넘었다" 하나뿐.

```python
# 노드 메모리: customer별 (window, count)
def local_precheck(customer, now):
    w = floor(now)                       # 현재 1초 윈도우
    st = local[customer]
    if st.window != w:                   # 새 윈도우 → 리셋
        st.window, st.count = w, 0
    if st.count >= 20:                   # 나 혼자 이미 20건 → Redis 갈 필요 없음
        return REJECT                    # 빠른 거부 (Redis 호출 0)
    st.count += 1
    return CALL_GLOBAL                   # 애매하면 글로벌에 위임
```

→ 로컬 계산 = **단순 정수 카운트 vs 한도**. `est` 가중평균 안 함 (부분 정보뿐이라 의미 없음).

**글로벌 계산** — 앞의 이동 윈도우 카운터를 Redis가 **전 노드 합산값**으로 돌림 (권위).

```lua
-- KEYS[1]=현재윈도우키, KEYS[2]=직전윈도우키
-- ARGV[1]=p(경과비율), ARGV[2]=limit(20)
local c_cur  = tonumber(redis.call('GET', KEYS[1]) or 0)
local c_prev = tonumber(redis.call('GET', KEYS[2]) or 0)
local est = c_cur + c_prev * (1 - tonumber(ARGV[1]))
if est < tonumber(ARGV[2]) then
    redis.call('INCR',   KEYS[1])
    redis.call('EXPIRE', KEYS[1], 2)
    return 1            -- allow
end
return 0               -- deny
```

여기서 `c_cur`, `c_prev`는 **여러 노드가 INCR한 합산값**. 로컬은 "노드별 6, 6, 6" 조각을 보지만, 글로벌은 그 합 `18`을 본다.

**한계**: 정상 부하에선 거의 모든 요청이 `CALL_GLOBAL`로 빠져 Redis를 침 → Redis 절감 효과가 과부하 때만 난다. 빠르지만 핫패스 RTT를 못 없앤다.

### 모델 B — Quota slice + 주기적 동기화

Redis 왕복을 진짜로 없애고 싶을 때. 중앙이 한도를 노드들에게 미리 나눠주고, 노드는 자기 몫 안에서 로컬로만 판정.

**로컬 계산** — `slice = 20 / 노드수`. 자기 slice 안에서는 Redis 없이 즉시 허용.

```python
def local_check(customer, now):
    w = floor(now); st = local[customer]
    if st.window != w: st.window, st.count = w, 0
    if st.count < st.slice:              # 내 몫(예: 6) 안 → 즉시 허용, Redis 0회
        st.count += 1
        return ALLOW
    return ASK_GLOBAL_FOR_MORE           # 내 몫 소진 → 글로벌에 추가 요청
```

→ 로컬 계산 = **`count < 내_slice`**. 핫패스에서 글로벌 estimate를 안 봄.

**글로벌 계산** — (1) 노드 보고 합산, (2) 불균등하면 slice 재분배.

```
# 100ms마다 또는 K건마다 노드 → Redis 보고
global_total = Σ 각 노드 보고 count        # 진짜 전 노드 합
남은_예산 = 20 - global_total
바쁜_노드.slice += 남은_예산 일부          # 동적 재분배
```

**함정**: LB가 불균등하면 망가짐. 고객 X 트래픽이 노드1에 18, 노드2/3엔 0이면 —
- 노드1은 slice 6만 허용 → **6 통과 후 12건 거부** (전체 한도 20은 남았는데!)
- 노드2/3의 slice 12는 **놀고 있음** (under-utilization)
- → **동적 재분배**(Google Doorman, Stripe식) 필수.

### 숫자 비교 — 앞 예시를 3노드로 분해

상황: 한도 20/s, `c_prev=18`, `p=0.3`, `c_cur=6`.

| | 노드1 | 노드2 | 노드3 | **글로벌(합)** |
|---|---|---|---|---|
| 현재 윈도우 로컬 count | 3 | 2 | 1 | **6 = c_cur** |
| 모델 A 로컬 판정 | 3<20 통과 | 2<20 통과 | 1<20 통과 | `est=6+18×0.7=18.6<20` → **최종 허용** |
| 모델 B slice(6) | 3<6 OK | 2<6 OK | 1<6 OK | 보고 합산 6 → 여유 |

**오버슈트가 생기는 순간**: 글로벌 실제 `c_cur=19`인데 동기화 지연으로 노드들이 옛 값을 들고 있으면 —
- 모델 B에서 노드1·노드2가 동시에 "내 slice 남았다" 판단 → 각자 1건 허용 → 글로벌 실제 **21** (한도 +1 초과).
- 오버슈트 폭 ≈ **동기화 주기 × 노드 수**. 이게 "근사를 받아들인다"의 구체적 의미.

### 흐름 다이어그램

```mermaid
flowchart TD
    R[요청 도착] --> L{로컬 사전판정}
    L -->|"모델A: 나 혼자 ≥20"| RJ[즉시 거부 - Redis 0회]
    L -->|"모델B: count < slice"| AL[즉시 허용 - Redis 0회]
    L -->|"애매 / slice 소진"| G[Global Redis Lua]
    G --> E["est = c_cur + c_prev×(1-p)<br/>전 노드 합산 기준"]
    E --> D{est < 20?}
    D -->|Yes| AL2[허용 + INCR]
    D -->|No| RJ2[거부 429]
    AL -.->|"100ms마다 배치 보고"| S[Redis 합산·slice 재분배]
    S -.->|새 slice 내려줌| L
```

### 모델 비교 요약

| | 로컬 계산 | 글로벌 계산 | 정확도 | Redis 부하 |
|---|---|---|---|---|
| **모델 A** | `내_count ≥ 20?` (부분, 거부만) | `est=c_cur+c_prev(1-p)` 전노드 합산 (권위) | 높음(오버슈트≈0) | 정상 부하서도 매 요청 |
| **모델 B** | `내_count < slice?` (자기 몫) | 보고 합산 + slice 재분배 | 낮음(±노드수 샘) | 핫패스 0회, 주기 동기화만 |

> 앞 예시의 `est=18.6`은 **글로벌만 계산할 수 있는 값** — 로컬은 자기 몫 `3` 밖에 못 본다.
> 한도를 빡빡하게 지켜야 하면 모델 A(권위·느림), 정상 부하 보호가 목적이면 모델 B(빠름·근사 허용).

---

## 4. 레벨별 심화 논의

### Real-field (실무)

- **2계층(Local + Global)이 디폴트** — Stripe, Cloudflare. 로컬 사전필터로 Redis 부하 절감, 배치 INCR로 왕복 횟수 감소.
- **Hot key / Whale 문제** — 특정 대형 고객·봇이 한 키에 트래픽 몰면 해당 Redis 샤드만 과열. → `customer_id:{shard_0..N}` 키 분할 후 합산, 또는 헤비 유저 전용 샤드 격리.
- **GCRA(redis-cell) 검토** — 키당 값 1개(다음 허용 시각 TAT), 윈도우 경계 burst 문제 구조적으로 없음, `CL.THROTTLE` 한 방에 원자 실행 + Retry-After 반환.

### Enterprise (엔터프라이즈)

- **다계층 한도(Hierarchical)** — 한 요청이 여러 한도를 동시 통과:

  | 계층 | 예시 |
  |---|---|
  | per-API-key | 키당 20/s |
  | per-user | 유저당 100/s |
  | per-organization | 조직(테넌트)당 10,000/s — SLA 등급별 |
  | per-endpoint | `/purchase`는 빡빡, `/health`는 느슨 |
  | global | 시스템 전체 보호선 |

  → 가장 빡빡한 한도가 거부 결정. 정책 엔진으로 추상화 (Envoy + Lyft ratelimit, Kong).
- **Rate limit ≠ Quota** — rate limit은 순간 burst(초당 20), quota는 누적 사용량(월 100만 건, 더 느슨한 일관성).
- **Multi-tenancy & 공정성** — noisy neighbor 방지. Weighted fair queueing, 테넌트별 격리.
- **Control plane 분리 + Hot reload** — 한도 값을 설정으로 빼서 재배포 없이 실시간 조정.
- **Observability** — 거부율·테넌트별 대시보드·근접 알림·감사 로그. 거부율 급증을 **트래픽 이상 탐지 신호**로도 활용.

### Senior expert (시니어 전문가)

- **이동 윈도우 카운터 0.003% 오차가 깨지는 조건** — "직전 윈도우 균등 분포" 가정 위에서의 수치. 직전 1초가 끝 100ms에 몰빵돼 있으면 과소평가(초과 통과), 앞쪽에 몰리면 과대평가(정상 거부). spiky 트래픽엔 sliding window log 또는 GCRA.
- **Lua 원자성의 비용** — Lua는 Redis 단일 스레드를 **블로킹**. 무거운 스크립트는 모든 명령을 멈춤 → O(1) 유지 필수. Cluster에선 Lua가 건드리는 모든 키가 같은 슬롯이어야 함 → `{customer_id}` **hash tag**로 묶어 같은 샤드에. (모르면 CROSSSLOT 에러)
- **Clock skew** — 윈도우 경계는 시간 기반. 노드별 시계가 다르면 경계 어긋남 → Redis `TIME` 명령으로 시간 통일.
- **강한 일관성은 불필요** — 어쩌다 21건 통과해도 치명적이지 않은 도메인. 분산 합의/강한 일관성은 오버엔지니어링. **AP > CP**가 정석, eventual consistency로 충분. 멀티 리전이면 리전별 로컬 카운터 + **CRDT**(증가 전용 카운터).
- **N-노드 한도 분배 함정** — "노드당 20/N" 정적 분배는 LB 불균등에서 한도 미달 활용/오버슈트. → 동적 쿼터 재분배(Doorman, Stripe식).
- **Fail-open의 디테일** — Redis 죽었을 때 마지막으로 알던 한도(stale)라도 로컬 폴백으로 들고 있어야 무한 통과 방지. 돈 걸린 경로는 부분 fail-close.

---

## 5. Redis Cluster 운영 시 문제점 — Hot Partition

> 계산을 Redis에서 하고 이를 Cluster로 확장하면, **"샤딩하면 부하가 자동으로 분산된다"**는 가정이 깨진다. 키 *개수*는 균등 분배되지만 키별 *트래픽*은 그렇지 않다.

### 왜 생기나 — 키 개수 ≠ 트래픽

Redis Cluster는 키를 `CRC16(key) % 16384` 슬롯에 배정하고, 슬롯을 노드에 매핑한다.

- 해시는 **키 개수**를 노드에 고르게 흩뿌린다. (1000만 customer_id → 균등 분배)
- 하지만 특정 헤비 고객·봇(whale)이 **한 customer_id에 트래픽을 몰면**, 그 키가 속한 슬롯 → 그 슬롯을 가진 **노드 한 대만 과열**된다. 이게 **Hot Partition(Hot Key)**.
- **단일 hot key는 샤딩으로 못 푼다.** 한 키는 정의상 한 슬롯·한 노드에만 존재하므로, 노드를 아무리 늘려도 그 키의 부하는 한 곳에 쏠린다.

```mermaid
flowchart LR
    subgraph Cluster["Redis Cluster (16384 슬롯)"]
        N1["노드1<br/>일반 고객 다수<br/>부하 ▁▁▁"]
        N2["노드2 🔥<br/>whale customer_id<br/>부하 ████████"]
        N3["노드3<br/>일반 고객 다수<br/>부하 ▁▁▁"]
    end
    W["whale 고객<br/>트래픽 폭주"] --> N2
    U["일반 고객 다수"] --> N1
    U --> N3
    N2 -.->|"이 노드만 과열<br/>= Hot Partition"| X[("Lua 단일 스레드까지<br/>겹쳐 더 느려짐")]
```

### 핵심 충돌 — 원자성(hash tag) ↔ 부하 분산

여기가 발표에서 짚으면 좋은 **트레이드오프**다.

- Lua로 원자성을 보장하려면 한 고객의 키들(현재·직전 윈도우)이 **같은 슬롯**에 있어야 한다 → `{customer_id}` **hash tag**로 묶는다.
- 그런데 hash tag로 묶는 행위가 곧 **그 고객의 모든 키를 한 슬롯에 모으는 것** → hot 고객일수록 hot partition이 **심해진다.**
- 즉 **"원자성을 위한 키 집중"과 "부하 분산을 위한 키 분산"이 정면충돌**한다. 둘 다 공짜로는 못 가진다.

### 대응책

| 방법 | 내용 | 비용 |
|---|---|---|
| **Key splitting** | hot 고객만 `{customer_id}:0..N`으로 쪼개 N개 슬롯에 분산, 판정 시 N개 합산 | 원자성·합산 로직 복잡↑ |
| **Local 2계층** (§3) | 로컬에서 명백한 초과를 미리 쳐내 hot 노드 Redis 호출 감소 | 근사·오버슈트 |
| **Hot key 격리** | 헤비 고객을 전용 샤드/전용 한도로 분리 | hot key 탐지 필요 |
| **Client-side 집계** | 게이트웨이가 일정 구간 모아 한 번에 반영 | 정확도↓ |

### Cluster 특유의 다른 함정 (같이 고려했다는 폭)

- **CROSSSLOT 에러** — 멀티키 Lua는 같은 슬롯이어야. hash tag 필수. (위 충돌의 원인)
- **리샤딩/슬롯 마이그레이션 중 일관성** — 슬롯 이동 중 `ASK`/`MOVED` 리다이렉트, 카운터가 일시적으로 두 노드에 흩어질 수 있음.
- **Replica 복제 지연** — master→replica 비동기 복제. master가 죽고 복제 안 된 카운트가 유실되면, failover 후 **카운터가 리셋되어 순간 한도 초과 통과**.
- **Failover 중 쓰기 불가** — 페일오버 동안 해당 슬롯 쓰기 차단 → §2의 fail-open/close 정책과 연결.

> **한 줄 정리**: "Redis Cluster로 수평 확장은 되지만, rate limiter는 **고객 단위로 트래픽이 쏠리는** 워크로드라 hot partition에 취약하다. 게다가 Lua 원자성을 위한 hash tag가 그 쏠림을 키운다. 그래서 key splitting + 로컬 2계층으로 hot 고객을 분산·흡수하는 걸 함께 고려했다."

---

## 6. 면접 클로징 한 문단

> "알고리즘은 이동 윈도우 카운터/GCRA 중 메모리·burst 특성으로 고르되, 진짜 설계는 **'근사를 받아들이는 2계층(Local + Global) + Lua 원자성(hash tag 주의) + fail-open + AP 일관성'**입니다. 로컬은 자기 노드가 본 조각만 싸게 세고, 글로벌은 전 노드 합을 비싸게 셉니다. Rate limiting은 강한 일관성을 추구할 도메인이 아니라, **가용성과 근사 정확도를 트레이드오프하는 문제**라고 봅니다."
