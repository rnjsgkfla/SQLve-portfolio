import { motion } from 'motion/react'

import sqlveWordmark from '@/assets/sqlveWordmark.png'
import { CARD } from '@/components/common/cardStyles'
import { LoginArt } from '@/components/login/loginArt'
import { LoginForm } from '@/components/login/loginForm'
import { cn } from '@/lib/utils'

/**
 * 로그인. 공통 레이아웃(AppLayout)을 쓰지 않는다.
 * 화면 전체에 실행계획 배경(LoginArt)을 깔고, 가운데 카드에 워드마크와 폼을 둔다.
 * 바탕색은 로그인 다음에 보는 서비스 선택 화면과 같다.
 */
export function LoginPage() {
  return (
    <div className="relative min-h-svh overflow-hidden bg-result-canvas">
      <LoginArt />
      <main className="relative flex min-h-svh items-center justify-center px-6 py-16">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className={cn('flex w-full max-w-[450px] flex-col gap-10 px-10 py-11', CARD)}
        >
          <div className="flex flex-col gap-4">
            <h1>
              <img
                src={sqlveWordmark}
                alt="SQLve"
                width={180}
                height={48}
                className="h-12 w-[180px] object-contain object-left"
              />
            </h1>
            <p className="text-[15px] tracking-[-0.01em] text-result-sub">
              당신의 쿼리를 SOLve하다
            </p>
          </div>
          <LoginForm />
        </motion.div>
      </main>
    </div>
  )
}
