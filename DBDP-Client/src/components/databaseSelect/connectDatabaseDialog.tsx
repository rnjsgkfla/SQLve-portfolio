import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { z } from 'zod'

import type { ConnectionInput, DbEnvironment, ServiceCreateRequest, SslMode } from '@/api/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { isNameDuplicateError, useCreateService, useTestConnection } from '@/hooks/useConnections'
import { cn } from '@/lib/utils'

import { ConnectionField } from './connectionField'
import { ConnectionTestResult } from './connectionTestResult'

/**
 * SSL 모드 선택 항목. 클라우드 DB는 REQUIRE 이상을 권장한다.
 * 값은 **대문자**다. 소문자로 보내면 백엔드가 400을 돌려준다.
 */
const SSL_MODES: { value: SslMode; label: string }[] = [
  { value: 'DISABLE', label: 'disable' },
  { value: 'PREFER', label: 'prefer (기본)' },
  { value: 'REQUIRE', label: 'require' },
  { value: 'VERIFY_FULL', label: 'verify-full' },
]

const DEFAULT_PORT = '5432'

/**
 * 단계. 1단계 스테이징(분석·재작성), 2단계 운영(모니터링).
 * 어느 단계에서 입력했는지가 곧 그 연결의 환경이라, 환경을 따로 고르지 않는다.
 */
const STEPS: { environment: DbEnvironment; title: string; description: string }[] = [
  {
    environment: 'STAGING',
    title: '스테이징 DB 연결',
    description: '분석과 재작성에 쓸 스테이징 DB부터 연결해요.',
  },
  {
    environment: 'PRODUCTION',
    title: '운영 DB 연결',
    description: '모니터링에 쓸 운영 DB를 연결해요. 쿼리는 실행하지 않아요.',
  },
]

/**
 * 입력칸 공통 클래스. 글자를 키운 만큼 칸 높이도 같이 키운다.
 * 테두리와 둥글기는 와이어프레임(02-1 새 데이터베이스 연결 (모달)-new)에 맞춘다.
 */
const inputClassName =
  'h-9 rounded-sm border-[#d5dbe3] md:text-base placeholder:text-[#8b95a1] focus-visible:border-brand focus-visible:ring-brand/20'

/** 서비스 이름 길이 제한. 백엔드 `ServiceCreateRequest`와 같다 */
const SERVICE_NAME_MAX = 40

const serviceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '서비스 이름을 입력하세요.')
    .max(SERVICE_NAME_MAX, `서비스 이름은 ${SERVICE_NAME_MAX}자 이내입니다.`),
  description: z.string().trim().max(200, '설명은 200자 이내입니다.'),
})

/** 연결 정보 검증 규칙. 길이 제한은 백엔드 `ConnectionRequest`와 같게 맞춘다 */
const connectionSchema = z.object({
  host: z.string().trim().min(1, '호스트를 입력하세요.').max(255, '호스트는 255자 이내입니다.'),
  port: z.coerce
    .number({ error: '포트는 숫자로 입력하세요.' })
    .int('포트는 정수로 입력하세요.')
    .min(1, '포트는 1~65535 사이입니다.')
    .max(65535, '포트는 1~65535 사이입니다.'),
  database: z
    .string()
    .trim()
    .min(1, '데이터베이스 이름을 입력하세요.')
    .max(63, '데이터베이스 이름은 63자 이내입니다.'),
  username: z.string().trim().min(1, '사용자를 입력하세요.').max(63, '사용자는 63자 이내입니다.'),
  password: z.string().min(1, '비밀번호를 입력하세요.').max(200, '비밀번호는 200자 이내입니다.'),
})

type ServiceValues = { name: string; description: string }
type ConnectionValues = {
  host: string
  port: string
  database: string
  username: string
  password: string
  sslMode: SslMode
}
type FieldErrors = Partial<Record<keyof ServiceValues | keyof ConnectionValues, string>>
type Pair<T> = [T, T]

const emptyService: ServiceValues = { name: '', description: '' }
const emptyConnection: ConnectionValues = {
  host: '',
  port: DEFAULT_PORT,
  database: '',
  username: '',
  password: '',
  sslMode: 'PREFER',
}

/** 두 입력값이 완전히 같은지 본다. 한 글자라도 다르면 이전 테스트 결과를 믿을 수 없다 */
function isSame(a: ConnectionValues, b: ConnectionValues) {
  return (Object.keys(a) as (keyof ConnectionValues)[]).every((field) => a[field] === b[field])
}

interface ConnectDatabaseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * 새 데이터베이스 연결 등록 다이얼로그 (와이어프레임 02-1 · 1단계 스테이징 / 2단계 운영).
 *
 * 서비스 하나에 스테이징·운영 연결을 한 쌍으로 받는다. 기획의 역할 분담대로 SQL 분석·재작성은
 * 스테이징에서, 모니터링은 운영에서 한다.
 *
 * 1단계(스테이징) 입력 → [연결 테스트] 성공 → [다음] → 2단계(운영) 입력 → [연결 테스트] 성공 →
 * [연결]. 각 단계는 지금 입력값 그대로 테스트에 성공해야 넘어간다. 2단계는 1단계 값(호스트·비밀번호
 * 빼고)을 미리 채운다.
 *
 * [연결]을 누르면 서비스 하나를 두 연결과 함께 한 번에 저장한다(`POST /api/services`). 서버가
 * 두 연결을 다시 테스트하고 둘 다 성공해야 저장하므로, 실패하면 아무것도 남지 않는다.
 */
export function ConnectDatabaseDialog({ open, onOpenChange }: ConnectDatabaseDialogProps) {
  const [step, setStep] = useState<0 | 1>(0)
  const [service, setService] = useState<ServiceValues>(emptyService)
  const [connections, setConnections] = useState<Pair<ConnectionValues>>([
    emptyConnection,
    emptyConnection,
  ])
  // 2단계에 처음 들어갈 때만 1단계 값을 채운다. 사용자가 고친 값을 덮어쓰지 않는다
  const [prefilled, setPrefilled] = useState(false)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [passwordVisible, setPasswordVisible] = useState(false)
  // 단계마다 어떤 값으로 연결 테스트를 했는지 기억한다. 응답을 기다리는 동안 값이 바뀔 수 있다
  const [testedValues, setTestedValues] = useState<Pair<ConnectionValues | null>>([null, null])

  const stagingTest = useTestConnection()
  const productionTest = useTestConnection()
  const create = useCreateService()

  const test = step === 0 ? stagingTest : productionTest
  const values = connections[step]
  const meta = STEPS[step]
  const testedNow = testedValues[step]

  /** 지금 단계의 입력값 그대로 테스트한 결과인지 */
  const resultIsCurrent = testedNow !== null && isSame(testedNow, values)
  const tested = test.data?.success === true && resultIsCurrent

  const nameError = isNameDuplicateError(create.error) ? create.error?.message : errors.name

  function reset() {
    setStep(0)
    setService(emptyService)
    setConnections([emptyConnection, emptyConnection])
    setPrefilled(false)
    setErrors({})
    setPasswordVisible(false)
    setTestedValues([null, null])
    stagingTest.reset()
    productionTest.reset()
    create.reset()
  }

  function handleOpenChange(next: boolean) {
    // 닫을 때 입력값과 결과를 비워, 다시 열면 빈 폼으로 시작한다
    if (!next) reset()
    onOpenChange(next)
  }

  function handleServiceChange(field: keyof ServiceValues, value: string) {
    setService((current) => ({ ...current, [field]: value }))
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
    if (create.isError) create.reset()
  }

  function handleChange<TField extends keyof ConnectionValues>(
    field: TField,
    value: ConnectionValues[TField],
  ) {
    setConnections((current) => {
      const next: Pair<ConnectionValues> = [...current]
      next[step] = { ...current[step], [field]: value }
      return next
    })
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
    // 입력값이 바뀌면 이전 테스트 결과와 저장 오류는 더 이상 맞지 않는다
    if (test.data || test.isError) test.reset()
    if (create.isError) create.reset()
  }

  /**
   * 검증을 통과하면 연결 테스트에 보낼 값을, 실패하면 칸마다 오류 문구를 남기고 null을 돌려준다.
   * 테스트 요청은 연결 한 건 모양(`ConnectionInput`)이라 이름과 환경을 함께 채운다.
   */
  function validate(index: 0 | 1): ConnectionInput | null {
    const fieldErrors: FieldErrors = {}
    const serviceResult = serviceSchema.safeParse(service)
    const connectionResult = connectionSchema.safeParse(connections[index])
    // 서비스 이름·설명은 1단계에서만 보이므로 1단계에서만 칸 오류로 띄운다
    if (!serviceResult.success && index === 0) {
      for (const issue of serviceResult.error.issues) {
        fieldErrors[issue.path[0] as keyof ServiceValues] ??= issue.message
      }
    }
    if (!connectionResult.success) {
      for (const issue of connectionResult.error.issues) {
        fieldErrors[issue.path[0] as keyof ConnectionValues] ??= issue.message
      }
    }
    setErrors(fieldErrors)
    if (!serviceResult.success || !connectionResult.success) return null
    return {
      ...connectionResult.data,
      name: serviceResult.data.name,
      description: serviceResult.data.description,
      sslMode: connections[index].sslMode,
      environment: STEPS[index].environment,
      dbKey: '',
    }
  }

  function handleTest() {
    const input = validate(step)
    if (!input) return
    setTestedValues((current) => {
      const next: Pair<ConnectionValues | null> = [...current]
      next[step] = values
      return next
    })
    test.mutate(input)
  }

  function goNext() {
    if (!prefilled) {
      // 같은 서비스의 운영·스테이징은 호스트만 다르고 나머지가 같은 경우가 많다.
      // 비밀번호는 다를 수 있어 비워 둔다
      setConnections(([staging]) => [staging, { ...staging, host: '', password: '' }])
      setPrefilled(true)
    }
    setErrors({})
    setPasswordVisible(false)
    setStep(1)
  }

  function save() {
    const staging = validate(0)
    const production = validate(1)
    if (!staging || !production) return
    const toConnection = ({
      host,
      port,
      database,
      username,
      password,
      sslMode,
    }: ConnectionInput) => ({
      host,
      port,
      database,
      username,
      password,
      sslMode,
    })
    const body: ServiceCreateRequest = {
      name: staging.name,
      ...(staging.description ? { description: staging.description } : {}),
      staging: toConnection(staging),
      production: toConnection(production),
    }
    create.mutate(body, {
      onSuccess: () => handleOpenChange(false),
      // 이름이 겹치면 서비스 이름을 고쳐야 하므로 1단계로 돌아가 이름 칸에 붙여 보여 준다
      onError: (error) => {
        if (isNameDuplicateError(error)) setStep(0)
      },
    })
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!tested) {
      handleTest()
      return
    }
    if (step === 0) goNext()
    else save()
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[calc(100svh-4rem)] gap-0 overflow-y-auto rounded-lg p-0 shadow-modal sm:max-w-[640px]">
        <form noValidate onSubmit={handleSubmit}>
          <DialogHeader className="px-5 pt-5 pb-4">
            <div className="flex items-center gap-2">
              <DialogTitle className="text-lg">{meta.title}</DialogTitle>
              {/* 1차 MVP는 PostgreSQL만 지원해 종류를 받지 않고 고정 표시한다 */}
              <span className="rounded-xs border border-line px-[7px] py-0.5 font-mono text-[12px] text-muted-foreground">
                PostgreSQL
              </span>
            </div>
            <DialogDescription className="text-sm">{meta.description}</DialogDescription>
          </DialogHeader>

          {/* 진행바: 막대 하나와 단계 수만. 단계 이름은 제목이 말한다 */}
          <div className="flex items-center gap-3 px-5 pb-4">
            <div
              role="progressbar"
              aria-label="연결 단계"
              aria-valuemin={1}
              aria-valuemax={STEPS.length}
              aria-valuenow={step + 1}
              className="h-1 flex-1 overflow-hidden rounded-full bg-[#e5e8eb]"
            >
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-300"
                style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
              />
            </div>
            <span className="text-[12px] font-medium text-[#6b7684]">
              {step + 1} / {STEPS.length}
            </span>
          </div>

          <div className="flex flex-col gap-4 px-5 pb-5">
            {step === 0 ? (
              <ConnectionField id="service-name" label="서비스 이름" required error={nameError}>
                <Input
                  id="service-name"
                  value={service.name}
                  onChange={(event) => handleServiceChange('name', event.target.value)}
                  placeholder="주문 서비스"
                  maxLength={SERVICE_NAME_MAX}
                  className={inputClassName}
                  aria-invalid={Boolean(nameError)}
                  aria-describedby={nameError ? 'service-name-error' : undefined}
                />
              </ConnectionField>
            ) : (
              <p className="rounded-md bg-[#f2f4f6] px-3 py-2.5 text-[13px] text-[#4e5968]">
                스테이징 값을 미리 채웠어요. 운영 DB의 호스트와 계정만 확인해 주세요.
              </p>
            )}

            <div className="grid grid-cols-[1fr_132px] gap-3">
              <ConnectionField id="connection-host" label="호스트" required error={errors.host}>
                <Input
                  id="connection-host"
                  value={values.host}
                  onChange={(event) => handleChange('host', event.target.value)}
                  placeholder={step === 0 ? '192.0.2.10, db.example.com' : 'db-prod.example.com'}
                  className={inputClassName}
                  aria-invalid={Boolean(errors.host)}
                  aria-describedby={errors.host ? 'connection-host-error' : undefined}
                />
              </ConnectionField>
              <ConnectionField id="connection-port" label="포트" required error={errors.port}>
                <Input
                  id="connection-port"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={values.port}
                  onChange={(event) => handleChange('port', event.target.value)}
                  className={cn(inputClassName, 'font-mono')}
                  aria-invalid={Boolean(errors.port)}
                  aria-describedby={errors.port ? 'connection-port-error' : undefined}
                />
              </ConnectionField>
            </div>

            <div className="grid grid-cols-[1fr_184px] gap-3">
              <ConnectionField
                id="connection-database"
                label="데이터베이스"
                required
                error={errors.database}
              >
                <Input
                  id="connection-database"
                  value={values.database}
                  onChange={(event) => handleChange('database', event.target.value)}
                  placeholder="tpcds"
                  className={inputClassName}
                  aria-invalid={Boolean(errors.database)}
                  aria-describedby={errors.database ? 'connection-database-error' : undefined}
                />
              </ConnectionField>
              <ConnectionField id="connection-ssl-mode" label="SSL 모드">
                <Select
                  value={values.sslMode}
                  onValueChange={(value) => handleChange('sslMode', value as SslMode)}
                >
                  <SelectTrigger
                    id="connection-ssl-mode"
                    aria-label="SSL 모드"
                    className="h-9! w-full rounded-sm border-[#d5dbe3] font-mono md:text-base"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    {SSL_MODES.map((mode) => (
                      <SelectItem key={mode.value} value={mode.value} className="font-mono text-sm">
                        {mode.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ConnectionField>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <ConnectionField
                id="connection-username"
                label="사용자"
                required
                hint="SELECT 권한만 있는 읽기 전용 계정을 써 주세요"
                error={errors.username}
              >
                <Input
                  id="connection-username"
                  value={values.username}
                  onChange={(event) => handleChange('username', event.target.value)}
                  placeholder="analyze_user"
                  autoComplete="off"
                  className={inputClassName}
                  aria-invalid={Boolean(errors.username)}
                  aria-describedby={errors.username ? 'connection-username-error' : undefined}
                />
              </ConnectionField>
              <ConnectionField
                id="connection-password"
                label="비밀번호"
                required
                hint="저장 후 다시 보이지 않습니다"
                error={errors.password}
              >
                <div className="relative">
                  <Input
                    id="connection-password"
                    type={passwordVisible ? 'text' : 'password'}
                    value={values.password}
                    onChange={(event) => handleChange('password', event.target.value)}
                    autoComplete="new-password"
                    className={cn(inputClassName, 'pr-9')}
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'connection-password-error' : undefined}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    // 이름은 고정하고 켜짐 / 꺼짐은 aria-pressed로만 알린다 ("비밀번호 표시, 선택됨")
                    aria-label="비밀번호 표시"
                    aria-pressed={passwordVisible}
                    onClick={() => setPasswordVisible((visible) => !visible)}
                    className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:bg-transparent"
                  >
                    {passwordVisible ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
                  </Button>
                </div>
              </ConnectionField>
            </div>

            {step === 0 && (
              <ConnectionField
                id="service-description"
                label="설명"
                hint={`메모용, 200자 이내 (${service.description.length}/200)`}
                error={errors.description}
              >
                <Textarea
                  id="service-description"
                  value={service.description}
                  onChange={(event) => handleServiceChange('description', event.target.value)}
                  placeholder="주문·결제를 담당하는 서비스"
                  maxLength={200}
                  className="min-h-16 rounded-sm border-[#d5dbe3] placeholder:text-[#8b95a1] focus-visible:border-brand focus-visible:ring-brand/20 md:text-base"
                  aria-invalid={Boolean(errors.description)}
                  aria-describedby={errors.description ? 'service-description-error' : undefined}
                />
              </ConnectionField>
            )}

            {test.isError && resultIsCurrent && (
              <p role="alert" className="text-[13px] text-destructive">
                {test.error.message}
              </p>
            )}
            {test.data && resultIsCurrent && <ConnectionTestResult result={test.data} />}
            {create.isError && !isNameDuplicateError(create.error) && (
              <p role="alert" className="text-[13px] text-destructive">
                {create.error.message}
              </p>
            )}

            {/* 테스트 전에는 다음에 할 일을 버튼 바로 위에서 알려 준다 */}
            {!test.isPending && !resultIsCurrent && (
              <p className="rounded-md bg-[#f2f4f6] px-3.5 py-3 text-[13px] font-medium tracking-[-0.01em] text-[#4e5968]">
                {step === 0
                  ? '연결 테스트에 성공하면 다음 단계로 넘어갈 수 있어요.'
                  : '연결 테스트에 성공하면 연결을 마칠 수 있어요.'}
              </p>
            )}
          </div>

          {/* 버튼 세 개의 무게: 취소·이전(흰 바탕 테두리) < 연결 테스트(회색) < 다음·연결(브랜드) */}
          <DialogFooter className="mx-0 mb-0 gap-2 border-t border-line bg-white px-5 py-3.5">
            <Button
              type="button"
              variant="outline"
              size="xl"
              onClick={() => (step === 0 ? handleOpenChange(false) : setStep(0))}
              className="rounded-sm border-[#d5dbe3] bg-white font-medium text-[#5b6472] shadow-none hover:bg-[#f9fafb]"
            >
              {step === 0 ? '취소' : '이전'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xl"
              disabled={test.isPending}
              onClick={handleTest}
              className="rounded-sm bg-[#f2f4f6] font-bold text-[#4e5968] shadow-none hover:bg-[#e5e8eb]"
            >
              {test.isPending && <Loader2 className="animate-spin" aria-hidden />}
              {test.isPending ? '연결 테스트 중' : '연결 테스트'}
            </Button>
            <Button
              type="submit"
              size="xl"
              // 지금 단계의 연결 테스트에 성공하기 전에는 넘어갈 수 없다
              disabled={!tested || create.isPending}
              title={tested ? undefined : '연결 테스트에 성공하면 누를 수 있습니다'}
              // 주 버튼은 gray/700 바탕, 마우스를 올리면 gray/900 (Figma design system > COLOR > "SQLve Blue (336791)", #193)
              className="rounded-sm bg-result-body font-semibold text-white shadow-none hover:bg-result-ink disabled:bg-[#e8ebef] disabled:text-[#b0b8c1] disabled:opacity-100"
            >
              {step === 0 ? '다음' : create.isPending ? '연결 중' : '연결'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
