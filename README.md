# SQLve

**느린 PostgreSQL 쿼리를 진단하고 개선안을 검토하는 팀 프로젝트입니다.** 개발자는 실행 계획에서 병목을 찾고, DBA는 원본과 후보 쿼리의 결과를 비교한 뒤 보고서에서 검토 결정을 내립니다.

[결과 비교 코드](DBDP-MCP/src/dbdp_mcp/tools/rewrite_comparison.py) · [보고서 생성](DBDP-Agent/src/reporting/builder.py) · [검토 흐름](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java) · [화면에 표시할 지표](DBDP-Client/src/components/report/reportFacts.ts)

## 중복 행 하나가 사라졌다면?

원본 쿼리가 `[1, NULL, 1]`을 반환했다고 가정합니다. 후보 쿼리의 결과에서 값의 종류와 개수, 순서를 각각 확인해야 합니다. [데모](demo.py)는 실제 비교 함수에 세 가지 입력을 넣습니다.

| 후보 결과 | 순서 조건 | 판정 | 이유 |
| --- | --- | --- | --- |
| `[NULL, 1, 1]` | 없음 | `passed` | 같은 값이 같은 횟수만큼 나타납니다. |
| `[NULL, 1]` | 없음 | `failed` | 1이 한 번 빠졌습니다. |
| `[NULL, 1, 1]` | 있음 | `unknown` | 순서가 달라 추가 검토가 필요합니다. |

한 번의 비교 결과는 해당 입력에만 적용됩니다. 이 검사는 모든 입력에 대한 SQL 동치성을 증명하지 않습니다.

### 로컬에서 확인하기

Python 3.11 이상 가상환경을 활성화하고 저장소 루트에서 실행합니다. 두 패키지를 함께 설치하면 MCP가 이 저장소의 에이전트 코드를 사용합니다. 데모와 아래 테스트는 DB나 API 키 없이 실행됩니다.

```sh
python -m pip install -r requirements.txt
python demo.py
python -m pytest -q DBDP-Agent/tests DBDP-MCP/tests
```

## 진단부터 검토까지

```mermaid
flowchart LR
    UI["React · SQL 입력"] --> API["Spring Boot · 분석 요청"]
    API --> A["Agent · 병목 진단"]
    A --> M["MCP · 조회와 비교"]
    M --> PG[("분석 대상 PostgreSQL")]
    A --> R["Rewrite · 후보 생성"]
    R --> M
    R --> B["보고서 구성"]
    A --> B
    B --> API
    API --> DBA["DBA 검토 화면"]
```

| 설계 문제 | 코드에서 확인할 부분 |
| --- | --- |
| 예상 계획과 실측 결과를 어떻게 구분할까? | [실행 계획 처리](DBDP-Agent/src/monitoring_agent/tools/plans.py)가 계획 모드와 노드별 정보를 정리합니다. [SQL 정책](DBDP-Agent/src/monitoring_agent/tools/sql_policy.py)은 도구에 전달할 문장을 검사합니다. |
| 기존 튜닝 사례를 어떻게 활용할까? | [사례 검색](DBDP-Server/src/main/java/com/dbdbdeep/domain/rewrite/service/CaseSearchService.java)과 [재사용 판단](DBDP-Agent/src/rewrite/core/reuse.py)이 후보 검토에 필요한 정보를 구성합니다. |
| 개선 근거를 어떻게 전달할까? | [인계 데이터](DBDP-Agent/src/rewrite/core/report_handoff.py)와 [보고서 흐름](DBDP-Server/src/main/java/com/dbdbdeep/domain/report/service/ReportFlowService.java)을 따라가면 진단 결과와 후보가 검토 단계로 넘어가는 과정을 볼 수 있습니다. |

## 모듈별 실행 환경

- [DBDP-Client](DBDP-Client)에서 Node.js 24와 pnpm 11로 `pnpm install --frozen-lockfile` 후 `pnpm dev` 또는 `pnpm build`를 실행합니다. 개발 서버는 `/api` 요청을 기본적으로 `http://localhost:8080`으로 전달합니다.
- [DBDP-Server](DBDP-Server)는 JDK 21과 Gradle 9.8.2를 기준으로 합니다. 서버 폴더에서 `gradle classes`로 컴파일합니다. 실행 전 [설정 파일](DBDP-Server/src/main/resources/application.yml)의 환경변수를 지정합니다.
- [DBDP-Agent](DBDP-Agent)와 [DBDP-MCP](DBDP-MCP)는 Python 패키지입니다. 도구별 접근 설정과 별도 모델이 필요한 기능은 로컬 환경에 맞춰 구성합니다. [DBA-Bench 관련 고지](DBDP-Agent/NOTICE)와 [해당 라이선스](DBDP-Agent/third-party/Apache-2.0.txt)를 함께 제공합니다.

### 전체 서비스를 연결할 때

| 구분 | 준비할 항목 |
| --- | --- |
| 앱 DB | pgvector를 사용할 수 있는 새 PostgreSQL DB와 `APP_DB_URL`, `APP_DB_USERNAME`, `APP_DB_PASSWORD` |
| 분석 대상 | 별도 테스트 DB와 읽기 전용 계정에 대한 `TARGET_DB_URL`, `TARGET_DB_USERNAME`, `TARGET_DB_PASSWORD` |
| 서버 설정 | 32바이트를 Base64로 인코딩한 `DBDP_MASTER_KEY`와 별도의 `DBDP_SERVICE_KEY`, `DBDP_TOOL_SESSION_MANAGE_KEY` |
| 분석 연동 | `AI_MODE` 기본값은 `stub`입니다. 실제 분석에는 에이전트와 MCP 주소, 서비스별 인증 설정이 필요합니다. |

이 저장소는 팀이 개발한 소스에서 진단·비교·보고서 흐름을 선별한 포트폴리오입니다. 운영 배포 설정, 직원 계정, 수집한 쿼리와 실행 기록, 모델 가중치는 포함하지 않습니다. 전체 화면을 사용하려면 테스트 계정과 분석용 데이터를 별도로 준비해야 합니다. 마이그레이션은 이 공개본 전용의 빈 DB에 적용하세요.

