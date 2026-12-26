# SQLve · PostgreSQL 쿼리 진단과 튜닝 검토

SQLve는 개발자가 느린 SQL의 원인을 찾고, 데이터베이스 관리자(DBA)가 개선 후보를 검토하는 서비스입니다. **쿼리를 바꿔도 결과가 같은가? 실행 시간은 줄었는가?** 개발자는 두 질문에 대한 근거를 보고서에 담아 검토를 요청하고, DBA는 보고서를 바탕으로 승인 여부를 결정합니다.

**[▶ 전체 시연 영상 보기 (3분 24초)](https://drive.google.com/file/d/1H3HIFtTTRV95EP5BwBGMxWkQUYZ492Zm/view)** · [주요 화면 6장면 (PDF)](https://drive.google.com/file/d/1be3n3s-W7f1U1FmSWHsZDnQsq1z65AZt/view) · [승인 요청과 튜닝 요청을 구분하는 코드](DBDP-Client/src/components/report/reportDecisionBar.tsx#L95-L138)

[![SQLve 전체 시연 보기 · 매장 순매출 쿼리의 개선 후보 비교](docs/sqlve-demo.svg)](https://drive.google.com/file/d/1H3HIFtTTRV95EP5BwBGMxWkQUYZ492Zm/view)

`00:22` 병목 알림 확인 · `01:29` 분석 목표 입력 · `01:53` 개선 후보 비교 · `02:35` DBA 검토 · `03:02` 대시보드 재확인

매장별 순매출과 상품군 순위가 원본과 일치하는지 확인하고, 실행 시간이 14.3초에서 0.86초로 줄어든 후보를 검토합니다. 성능 수치와 승인·배포 과정은 TPC-DS 데이터를 활용한 시연 예시입니다.

[개인 기여](#개인-기여) · [결과 비교 예시](#결과-비교-예시) · [시스템 아키텍처](#시스템-아키텍처) · [AI 아키텍처](#ai-아키텍처) · [설계와 구현](#설계와-구현) · [실행과 검증](#실행과-검증)

| 구분 | 내용 |
| --- | --- |
| 프로젝트 | 팀 프로젝트 · PostgreSQL 성능 진단 및 SQL 재작성 |
| 담당 영역 | AI 에이전트와 백엔드 연동, SQL 결과 비교, 검증 근거를 담은 보고서 |
| 기술 스택 | React · TypeScript · Spring Boot · Java 21 · Python · FastAPI · MCP · PostgreSQL · pgvector |

## 개인 기여

제가 맡은 작업은 진단 결과에서 개선 후보를 만들고, 그 후보를 검토할 수 있는 근거와 함께 전달하는 과정입니다.

| 해결할 문제 | 구현한 내용 | 관련 코드 |
| --- | --- | --- |
| 직접 입력한 SQL과 모니터링에서 발견한 SQL의 진단 형식이 다릅니다. | 두 진단 경로의 재작성 조건을 구분하고 보고서 입력을 저장했습니다. 필요한 정보가 부족하면 누락 사유도 남겼습니다. | [진단 분기와 보고서 인계](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java#L246-L307) |
| 과거의 성공 사례가 현재 DB에도 적용된다고 단정하기 어렵습니다. | DB와 승인 상태, 유효 기간을 반영한 사례 검색을 구현하고 재작성 요청에 맞는 도구 세션을 연결했습니다. | [사례 검색](DBDP-Server/src/main/java/com/dbdbdeep/domain/rewrite/service/CaseSearchService.java#L35-L47) · [세션 발급](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java#L136-L162) |
| SQL을 바꾸면서 중복 행이나 정렬 순서가 달라질 수 있습니다. | 동일한 DB 스냅샷에서 원본과 후보를 비교하고, 판정할 수 없는 경우를 별도로 처리했습니다. | [결과 비교](DBDP-MCP/src/dbdp_mcp/tools/rewrite_comparison.py#L168-L254) · [비교 테스트](DBDP-MCP/tests/test_rewrite_comparison.py) |
| 후보가 여러 개일 때 확인한 결과와 승인하려는 SQL이 엇갈릴 수 있습니다. | 분석 상세와 검토 요청에서 같은 후보 ID를 쓰도록 연결하고, 보고서에서 원본 관측값과 후보 미측정을 구분했습니다. | [후보 관리](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java#L279-L287) · [보고서 지표](DBDP-Client/src/components/report/reportFacts.ts) |

## 결과 비교 예시

주문 테이블에서 고객 ID를 조회한 결과가 `[1, NULL, 1]`이라고 가정해 보겠습니다. 고객 ID가 1인 주문은 두 건입니다. 후보 SQL에 `DISTINCT`를 추가하면 고객 ID의 종류는 그대로지만 주문 한 건에 해당하는 행이 사라집니다.

[로컬 데모](demo.py)는 실제 행 비교 함수에 아래 세 가지 결과를 전달합니다.

| 후보 결과 | 원본의 정렬 조건 | 판정 | 판단 근거 |
| --- | --- | --- | --- |
| `[NULL, 1, 1]` | 없음 | `passed` | 각 값이 나타나는 횟수가 같습니다. |
| `[NULL, 1]` | 없음 | `failed` | 고객 1의 행이 한 건 줄었습니다. |
| `[NULL, 1, 1]` | 있음 | `unknown` | 행의 순서가 달라졌고, 정렬 키의 동점 때문에 생긴 차이인지 알 수 없습니다. |

핵심은 **중복 횟수를 보존하고, 확인할 수 없는 차이를 따로 표시하는 것**입니다. [`_compare_rows`](DBDP-MCP/src/dbdp_mcp/tools/rewrite_comparison.py#L184-L191)는 두 행 목록이 다르면 `Counter`로 각 행의 출현 횟수를 비교합니다. 값과 횟수가 일치해도 순서가 중요하면 판단을 보류합니다.

## 시스템 구조

### 시스템 아키텍처

[![SQLve 시스템 아키텍처. 개발자와 DBA가 사용하는 웹 화면, 백엔드, 모니터링, AI 및 MCP 서버와 데이터베이스의 연결](docs/system-architecture.png)](docs/system-architecture.png)

팀 프로젝트에서 사용한 배포 구성입니다. 운영 DB의 지표와 로그는 장애 원인을 찾는 데 사용합니다. 원본 SQL과 수정안은 스테이징 DB의 [같은 스냅샷에서 실행해 결과를 비교](DBDP-MCP/src/dbdp_mcp/tools/rewrite_comparison.py#L215-L254)합니다.

### AI 아키텍처

[![SQLve AI 아키텍처. 운영 경보와 SQL 점검을 진단한 뒤 백엔드가 재작성 여부를 결정하고 DBA가 보고서를 검토하는 흐름](docs/ai-architecture.png)](docs/ai-architecture.png)

진단 결과에 따라 백엔드가 [SQL 재작성 여부](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java#L329-L338)를 결정합니다. 튜닝이 필요하면 제가 맡은 **Rewrite Agent**가 [DBA가 승인한 유사 사례](DBDP-Server/src/main/java/com/dbdbdeep/domain/rewrite/service/CaseSearchService.java#L34-L46)를 참고해 수정안을 만듭니다. 개발자는 검증을 통과한 후보가 있으면 승인을 요청합니다. 검증이 중단된 경우에도 보고서를 보내 [DBA에게 튜닝을 요청](DBDP-Client/src/components/report/reportDecisionBar.tsx#L95-L138)할 수 있습니다.

<details>
<summary>진단부터 보고서 작성까지 단계별 흐름 보기</summary>

```mermaid
flowchart TD
    Q["개발자 · SQL 분석 요청"] --> QC["Query Check"]
    M["모니터링 · 이상 징후"] --> MA["Monitoring"]
    QC --> F{"Spring Boot · 재작성 조건 판단"}
    MA --> F
    F -->|"개선 필요 · 입력 확보"| R["Rewrite · 승인 사례 검색과 후보 생성"]
    F -->|"직접 보고 또는 입력 부족"| B["Report Builder"]
    R --> K[("PostgreSQL · pgvector 사례 저장소")]
    R --> T["MCP · 조회와 후보 검증"]
    T --> DB[("분석 대상 PostgreSQL")]
    T -->|"비교 결과"| R
    R -->|"후보와 검증 근거"| B
    B --> UI["React · 보고서와 DBA 검토"]
```

</details>

| 사용자 | 화면에서 하는 일 | 구현 |
| --- | --- | --- |
| 개발자 | SQL을 입력하고 실행 계획과 재작성 후보를 확인한 뒤 검토를 요청합니다. | [분석 화면](DBDP-Client/src/pages/analysisPage.tsx) · [분석 파이프라인](DBDP-Server/src/main/java/com/dbdbdeep/domain/pipeline/service/AnalysisPipeline.java) |
| 운영 담당자 | 대시보드에서 이상 징후를 확인하고 진단 대상과 관련 지표를 살펴봅니다. | [대시보드](DBDP-Client/src/pages/dashboardPage.tsx) · [모니터링 서비스](DBDP-Server/src/main/java/com/dbdbdeep/domain/monitoring/service/MonitoringService.java) |
| DBA | 진단 근거와 후보별 검증 결과를 읽고 승인·반려·보류 또는 추가 튜닝 여부를 결정합니다. | [보고서 상세](DBDP-Client/src/pages/reportDetailPage.tsx) · [검토 처리](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportReviewService.java#L395-L446) |

## 설계와 구현

### 1. 진단 결과에 따라 재작성 여부 결정

[`ReportFlowService.required`](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java#L329-L338)는 진단 경로마다 다른 기준을 사용합니다.

- **직접 분석**에서는 Query Check의 결론이 `rewrite_recommended`일 때 재작성을 요청합니다.
- **모니터링**에서는 진단이 `tuning_agent`로 분류되고 튜닝 대상이 필요하다고 표시된 경우에만 진행합니다. SQL이나 파라미터를 확보하지 못하면 보고서에 차단 사유를 남깁니다.
- **재작성 단계**에서 잠금 대기나 차단 프로세스가 확인되면 `OPERATIONAL_CAUSE`로 분류합니다. 이때는 쿼리 문법을 바꾸기 전에 경합 원인을 확인해야 합니다. [재작성 판단 코드](DBDP-Agent/src/rewrite/core/session.py#L210-L236)

### 2. 과거 사례를 현재 요청에 맞게 검증

[사례 검색 쿼리](DBDP-Server/src/main/java/com/dbdbdeep/domain/rewrite/service/CaseSearchService.java#L35-L47)는 대상 DB 또는 같은 DB 식별자에 연결된 사례 중 검증과 승인을 거쳐 성능이 개선된 사례를 추립니다. 유효 기간, 임베딩 모델, 차원, 전처리 버전을 확인한 뒤 벡터 유사도로 정렬합니다.

검색된 사례는 후보를 만드는 참고 자료입니다. 에이전트는 [현재 요청의 관측 시점과 스키마](DBDP-Agent/src/rewrite/core/session.py#L186-L236)를 확인합니다. 적용 가능한 사례가 없으면 `NO_RELEVANT_CASE` 등 사유를 돌려줍니다.

### 3. 결과 일치와 성능 측정을 분리

| 확인할 질문 | 처리 방식 |
| --- | --- |
| 두 SQL이 같은 데이터를 읽었는가? | 읽기 전용 `REPEATABLE READ` 트랜잭션에서 동일한 파라미터로 실행합니다. |
| 반환 형식도 같은가? | 열 이름, 타입, 타입 세부 정보와 행별 출현 횟수를 비교합니다. |
| 일부만 읽은 결과로 판단했는가? | 비교 상한은 1,000행입니다. 상한 초과, 시간 초과, 정렬된 `LIMIT` 경계의 동점 여부를 확인하기 어려운 경우는 `unknown`으로 남깁니다. |
| 실제로 실행 시간이 줄었는가? | [실행 계획 요약](DBDP-Agent/src/monitoring_agent/tools/plans.py#L75-L128)에서 예상 계획과 실측 계획을 구분합니다. 실측한 경우 반복 횟수를 반영하고 자식 노드 시간을 뺀 값을 노드 자체 시간으로 추정합니다. |

`passed`는 해당 입력과 스냅샷에서 비교 기준을 충족했다는 뜻입니다. 다른 입력에서도 결과가 같은지, 실행 시간이 줄었는지는 별도로 검증해야 합니다.

### 4. 보고서와 승인 대상을 일치시키기

[보고서 지표 생성 코드](DBDP-Client/src/components/report/reportFacts.ts#L15-L54)는 [화면](DBDP-Client/src/components/report/reportSections.tsx)과 [인쇄용 보고서](DBDP-Client/src/components/report/reportPrint.tsx)에 같은 값을 제공합니다. 비어 있는 값에는 미수집·수집 실패·해당 없음 등의 이유를 표시합니다.

[승인 처리](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportReviewService.java#L395-L446)에서는 보고서 버전과 승인 대상 해시를 대조합니다. DBA가 다른 후보를 선택하면 그 후보의 유효성을 확인하고 결정 시점의 SQL을 기록합니다. 기본 설정에서는 요청자 본인이 자신의 보고서를 승인할 수 없습니다.

## 실행과 검증

공개본에서 Python 테스트 **118개**가 통과했습니다. 데모로 중복 행과 정렬 조건에 따른 세 가지 판정을 재현할 수 있습니다.

### DB 연결 없이 비교 로직 실행

Python 3.11 이상이 필요합니다. 패키지를 설치한 뒤에는 데모와 테스트에 DB 연결이나 외부 API 키가 필요하지 않습니다.

```sh
git clone https://github.com/rnjsgkfla/SQLve-portfolio.git
cd SQLve-portfolio
python -m venv .venv
```

가상환경을 활성화합니다. macOS와 Linux에서는 `source .venv/bin/activate`, Windows PowerShell에서는 `.\.venv\Scripts\Activate.ps1`을 사용합니다.

```sh
python -m pip install -r requirements.txt
python demo.py
python -m pytest -q DBDP-Agent/tests DBDP-MCP/tests
```

데모의 판정은 차례로 `passed`, `failed`, `unknown`입니다. 행 비교 단계만 실행하므로 실제 DB 성능 수치는 출력하지 않습니다.

| 공개본에서 확인한 범위 | 결과 |
| --- | --- |
| [에이전트 테스트](DBDP-Agent/tests) | 86개 통과 · SQL 실행 정책, 실행 계획 요약, 관측 근거, 검증 기록 조회 |
| [MCP 테스트](DBDP-MCP/tests/test_rewrite_comparison.py) | 32개 통과 · 중복 행, NULL, 정렬, 순위 동점, 지원하지 않는 쿼리 처리 |
| 프런트엔드 | TypeScript 검사와 Vite 프로덕션 빌드 통과 |

<details>
<summary><strong>프런트엔드와 서버 실행 환경</strong></summary>

| 모듈 | 준비와 실행 |
| --- | --- |
| [DBDP-Client](DBDP-Client) | Node.js 24와 pnpm 11을 사용합니다. 모듈 폴더에서 `pnpm install --frozen-lockfile` 후 `pnpm dev` 또는 `pnpm build`를 실행합니다. 개발 프록시의 기본 대상은 `http://localhost:8080`입니다. |
| [DBDP-Server](DBDP-Server) | JDK 21과 Gradle 9.8.2 기준입니다. 모듈 폴더에서 `gradle classes`로 컴파일합니다. 실행 전에 [서버 설정](DBDP-Server/src/main/resources/application.yml)을 확인합니다. |
| [DBDP-Agent](DBDP-Agent) · [DBDP-MCP](DBDP-MCP) | 루트의 `requirements.txt`가 두 패키지를 함께 설치합니다. 실제 분석에는 에이전트, 모델, 도구 서버 연결이 추가로 필요합니다. |

**전체 서비스에 필요한 설정**

- 앱 DB에는 pgvector를 사용할 수 있는 빈 PostgreSQL DB를 준비하고 `APP_DB_URL`, `APP_DB_USERNAME`, `APP_DB_PASSWORD`를 지정합니다.
- 분석용 테스트 DB에는 읽기 전용 계정을 준비하고 `TARGET_DB_URL`, `TARGET_DB_USERNAME`, `TARGET_DB_PASSWORD`를 지정합니다.
- `DBDP_MASTER_KEY`에는 32바이트를 Base64로 인코딩한 값을 사용합니다. `DBDP_SERVICE_KEY`와 `DBDP_TOOL_SESSION_MANAGE_KEY`는 별도로 설정합니다.
- 공개본의 `AI_MODE` 기본값은 `stub`입니다. 실제 분석을 실행하려면 각 서비스 주소와 인증값, 테스트 계정, 분석할 데이터를 준비해야 합니다.

</details>

**공개 범위** · 팀 프로젝트의 실제 소스에서 진단, 재작성, 검토 흐름을 선별했습니다. 운영 배포 설정, 직원 계정, 수집한 SQL과 실행 기록, 모델 가중치는 제외했습니다. 위 검증 범위에는 외부 DB와 모델을 연결한 전체 서비스 테스트가 포함되지 않습니다.

[DBA-Bench 관련 고지](DBDP-Agent/NOTICE) · [Apache License 2.0](DBDP-Agent/third-party/Apache-2.0.txt)
