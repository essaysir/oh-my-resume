# JD 도메인별 어휘 카탈로그

3개 도메인. 사용자가 도메인을 고르면 메인 세션과 세 서브에이전트 모두 이 어휘를 일관되게 사용한다.

## 1. 백엔드 엔지니어 (BE)

**대표 문제 영역:**
- 트래픽 폭증 / 성능 저하 (p99 latency, throughput)
- 데이터 정합성 / race condition / eventual consistency
- 결제·주문 같은 미션 크리티컬 트랜잭션
- 마이크로서비스 경계 / 분산 트랜잭션
- 운영 안정성 / 인시던트 / 온콜

**자주 등장하는 도구 어휘:**
- 언어/프레임워크: Java/Spring, Kotlin/Spring, Go, Python/FastAPI, Node/NestJS
- DB: Postgres, MySQL, Redis, MongoDB, DynamoDB, Kafka, RabbitMQ
- 인프라: AWS (EC2, RDS, S3, Lambda, SQS), GCP, k8s, Terraform, ArgoCD
- 관찰성: Datadog, Grafana, Prometheus, Sentry, OpenTelemetry

**전형적인 지표:**
- p50/p95/p99 latency, RPS/TPS, error rate, MTTR, MTBF
- 비용: 인스턴스 수, 월간 인프라 비용
- 트래픽: DAU, MAU, peak QPS

**시나리오 예시:**
- "주문 시스템에서 race condition으로 중복 결제가 발생"
- "추천 API의 p99가 1.2s까지 튀어 검색 이탈률 증가"
- "Kafka consumer lag이 누적되어 데이터 정합성 깨짐"

---

## 2. 프로덕트 엔지니어 (Product)

**대표 문제 영역:**
- 사용자 행동 변화에 따른 UX/기능 개선
- A/B 테스트, 가설 검증, 지표 무브먼트
- 풀스택 (FE+BE) 기능 빠른 출시
- 온보딩 / 활성화 / 리텐션 funnel
- 결제/구독 같은 매출 직결 플로우

**자주 등장하는 도구 어휘:**
- 프론트엔드: React/Next.js, TypeScript, Tailwind, shadcn/ui
- 백엔드: 가벼운 스택 (Node, Bun, Python/FastAPI), Supabase, Firebase
- 데이터: GrowthBook, PostHog, Amplitude, Mixpanel, BigQuery, dbt
- 결제: Stripe, Toss Payments, RevenueCat

**전형적인 지표:**
- conversion rate, retention (D1/D7/D30), DAU/MAU
- A/B test lift (%, p-value), funnel drop-off
- 매출: ARPU, LTV, MRR/ARR, 구독 전환율

**시나리오 예시:**
- "온보딩 3단계에서 60% 이탈 → 1단계 압축 후 활성화율 1.8배"
- "구독 페이지 가격 표기 A/B 테스트로 전환율 +12%"
- "추천 위젯을 카드형에서 리스트형으로 → 클릭률 +24%"

---

## 3. AI-native 엔지니어 (AI-native)

**대표 문제 영역:**
- LLM 기반 기능 (검색, 분류, 추출, 생성)을 프로덕션에 안정적으로 굴리기
- RAG (Retrieval-Augmented Generation) 품질 / hallucination 제어
- Eval / 회귀 방지 / 프롬프트 변경의 안전성
- 비용 (토큰) 최적화, 캐싱, batching
- Agent loop, tool use, multi-step reasoning의 신뢰성

**자주 등장하는 도구 어휘:**
- 모델: GPT-4o, GPT-4o-mini, Claude Opus/Sonnet/Haiku, Gemini
- 프레임워크: Anthropic SDK, OpenAI SDK, LangChain, LlamaIndex, LangGraph, Vercel AI SDK
- 벡터DB: pgvector, Pinecone, Weaviate, Qdrant
- Eval: Braintrust, LangSmith, custom golden set + LLM-as-judge
- 인프라: prompt caching, batch API, streaming, fine-tuning, embeddings

**전형적인 지표:**
- accuracy, precision/recall on golden set
- hallucination rate, citation rate
- 토큰 비용 (per request, per month), cache hit rate
- p50/p99 latency including time to first token (TTFT)

**시나리오 예시:**
- "RAG 답변의 hallucination이 18% → citation grounding + reranker 도입으로 4%로 감소"
- "Agent loop에서 tool 호출 실패 시 무한 루프 → max_steps + structured retry로 안정화"
- "월 토큰 비용 $14k → prompt caching + small model routing으로 $3.8k"

---

## 도메인 선택 가이드

사용자가 결정하기 어려워하면 다음 한 줄 질문으로 좁힌다.

> "주로 어떤 종류의 일을 했었나요 (또는 하고 싶은가요)? — 트래픽/성능 같은 인프라(BE), 사용자 행동과 매출 지표(Product), 아니면 LLM/AI 기능을 안정적으로 굴리는 일(AI-native)?"

도메인이 선택되면 STAR 질문도 해당 도메인 어휘로 살짝씩 frame 한다. 예를 들어 AI-native라면 "원인" 질문에서 "프롬프트 문제로 보였는데 사실 retrieval 품질이었다 같은 반전이 있었나요?"처럼.
