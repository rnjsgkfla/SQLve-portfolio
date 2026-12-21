import { Eye } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router'
import { z } from 'zod'

import eyeOffIcon from '@/assets/icons/eyeOff.svg'
import lockIcon from '@/assets/icons/lock.svg'
import userIcon from '@/assets/icons/user.svg'
import { PRIMARY_BUTTON } from '@/components/common/cardStyles'
import { Button } from '@/components/ui/button'
import { ROUTES } from '@/constants/routes'
import { useLogin } from '@/hooks/useLogin'
import { cn } from '@/lib/utils'

import { LoginField } from './loginField'

const loginSchema = z.object({
  employeeNo: z.string().trim().min(1, '사번을 입력하세요.'),
  password: z.string().min(1, '비밀번호를 입력하세요.'),
})

type FieldErrors = Partial<Record<keyof z.infer<typeof loginSchema>, string>>

/**
 * 로그인 폼: 사번 ID, 비밀번호(표시 / 숨기기), 로그인 버튼.
 * 빈 값은 보내기 전에 막고, 서버 오류(예: 사번 또는 비밀번호 불일치)는 버튼 위에 보여 준다.
 * 로그인에 성공하면 서비스 선택 화면으로 이동한다.
 */
export function LoginForm() {
  const navigate = useNavigate()
  const location = useLocation()
  const login = useLogin()

  /**
   * 로그인 뒤 갈 주소. 보호 화면에서 튕겨 온 경우(`RequireAuth`가 남긴 `state.from`)
   * 보던 주소로 돌려보내고, 그냥 로그인 화면으로 들어왔으면 서비스 선택으로 간다.
   *
   * 로그인 화면 자신으로는 보내지 않는다. 되돌아오는 길이 생긴다.
   */
  const from = (location.state as { from?: Location } | null)?.from
  const redirectTo =
    from && from.pathname !== ROUTES.LOGIN
      ? `${from.pathname}${from.search}`
      : ROUTES.DATABASE_SELECT

  const [employeeNo, setEmployeeNo] = useState('')
  const [password, setPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [errors, setErrors] = useState<FieldErrors>({})

  // 값을 고치기 시작하면 그 칸의 오류와 서버 오류 문구를 지운다 (다음 제출까지 남아 있지 않게)
  function handleChange(field: keyof FieldErrors, value: string) {
    if (field === 'employeeNo') setEmployeeNo(value)
    else setPassword(value)
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
    if (login.isError) login.reset()
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = loginSchema.safeParse({ employeeNo, password })
    if (!result.success) {
      const fieldErrors: FieldErrors = {}
      for (const issue of result.error.issues) {
        const field = issue.path[0] as keyof FieldErrors
        fieldErrors[field] ??= issue.message
      }
      setErrors(fieldErrors)
      return
    }
    setErrors({})
    login.mutate(result.data, {
      onSuccess: () => void navigate(redirectTo, { replace: true }),
    })
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-[22px]">
      <div className="flex flex-col gap-5">
        <LoginField
          id="employee-no"
          label="사번 ID"
          icon={userIcon}
          placeholder="예 : 2024A0137"
          autoComplete="username"
          value={employeeNo}
          onChange={(event) => handleChange('employeeNo', event.target.value)}
          error={errors.employeeNo}
        />
        <LoginField
          id="password"
          label="비밀번호"
          icon={lockIcon}
          type={passwordVisible ? 'text' : 'password'}
          placeholder="비밀번호를 입력하세요"
          autoComplete="current-password"
          value={password}
          onChange={(event) => handleChange('password', event.target.value)}
          error={errors.password}
          trailing={
            <Button
              type="button"
              variant="ghost"
              // 이름은 고정하고 켜짐 / 꺼짐은 aria-pressed로만 알린다 ("비밀번호 표시, 선택됨")
              aria-label="비밀번호 표시"
              aria-pressed={passwordVisible}
              onClick={() => setPasswordVisible((visible) => !visible)}
              // 와이어프레임 아이콘 크기(18px)에 맞추고, 입력칸 안이라 마우스를 올려도 배경을 칠하지 않는다
              className="size-[18px] rounded-xs border-0 p-0 hover:bg-transparent focus-visible:ring-brand/30"
            >
              {passwordVisible ? (
                // 와이어프레임에는 숨김 상태 아이콘만 있어 표시 상태는 같은 굵기, 색의 lucide 아이콘을 쓴다
                <Eye className="size-[18px] text-ink-tertiary" strokeWidth={1.7} aria-hidden />
              ) : (
                <img src={eyeOffIcon} alt="" width={18} height={18} />
              )}
            </Button>
          }
        />
      </div>

      <div className="flex flex-col gap-[22px]">
        {login.isError && (
          <p role="alert" className="-mb-2 text-xs text-destructive">
            {login.error.message}
          </p>
        )}
        <Button
          type="submit"
          disabled={login.isPending}
          /*
            바탕은 앱 주 버튼과 같은 색(`분석 실행`, ERD 맵의 `SQL 분석하기`와 한 값).
            크기만 와이어프레임 로그인 버튼(높이 48px)에 맞춰 덮어쓴다
          */
          className={cn(
            PRIMARY_BUTTON,
            'h-12 w-full rounded-sm border-0 text-[15px] font-bold focus-visible:ring-brand/40 disabled:opacity-70',
          )}
        >
          {login.isPending ? '로그인 중' : '로그인'}
        </Button>
        <p className="text-xs text-ink-secondary">별도 가입 없이 그룹사 계정으로 이용해요.</p>
      </div>
    </form>
  )
}
