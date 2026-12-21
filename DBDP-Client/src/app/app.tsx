import { QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { RouterProvider } from 'react-router/dom'

import { Toaster } from '@/components/ui/sonner'

import { queryClient } from './queryClient'
import { router } from './router'

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      {/* 와이어프레임처럼 헤더와 에디터 툴바 아래, 오른쪽 위에 표시 (헤더 96px에 맞춰 내렸다) */}
      <Toaster position="top-right" offset={{ top: 176, right: 40 }} />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  )
}
