import { createBrowserRouter } from 'react-router'

import { RequireAuth } from '@/components/auth/requireAuth'
import { AppLayout } from '@/components/layout/appLayout'
import { ROUTES } from '@/constants/routes'
import { AnalysisPage } from '@/pages/analysisPage'
import { DashboardPage } from '@/pages/dashboardPage'
import { DatabaseSelectPage } from '@/pages/databaseSelectPage'
import { ErdMapPage } from '@/pages/erdMapPage'
import { IntroPage } from '@/pages/introPage'
import { LoginPage } from '@/pages/loginPage'
import { NotFoundPage } from '@/pages/notFoundPage'
import { ReportDetailPage } from '@/pages/reportDetailPage'
import { ReportPage } from '@/pages/reportPage'

export const router = createBrowserRouter([
  // 첫 화면은 서비스 소개다. 로그인 없이 열리고, 이미 로그인했으면 버튼만 서비스로 가기로 바뀐다
  { path: ROUTES.ROOT, element: <IntroPage /> },
  { path: ROUTES.LOGIN, element: <LoginPage /> },
  // 로그인 아래의 화면은 모두 세션이 있어야 열린다. 없으면 로그인으로 보낸다
  {
    element: <RequireAuth />,
    children: [
      { path: ROUTES.DATABASE_SELECT, element: <DatabaseSelectPage /> },
      // 개선 이력(/history)은 MVP 제외다. 라우트를 두지 않아 주소로 들어오면 404로 간다
      {
        element: <AppLayout />,
        children: [
          { path: ROUTES.DASHBOARD, element: <DashboardPage /> },
          { path: ROUTES.ERD_MAP, element: <ErdMapPage /> },
          { path: ROUTES.ANALYSIS, element: <AnalysisPage /> },
          { path: ROUTES.REPORTS, element: <ReportPage /> },
          { path: ROUTES.REPORT_DETAIL, element: <ReportDetailPage /> },
        ],
      },
    ],
  },
  { path: ROUTES.NOT_FOUND, element: <NotFoundPage /> },
])
