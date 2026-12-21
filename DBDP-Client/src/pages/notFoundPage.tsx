import { Link } from 'react-router'

import { ROUTES } from '@/constants/routes'

export function NotFoundPage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4">
      <h1 className="text-2xl font-semibold">페이지를 찾을 수 없어요</h1>
      <Link to={ROUTES.ROOT} className="text-sm underline">
        처음으로
      </Link>
    </div>
  )
}
