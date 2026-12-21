import { cn } from 'cn'

import { PRIMARY_BUTTON } from '@/components/common/cardStyles'
import { buttonVariants } from '@/components/ui/button'

/** 소개 페이지의 주 버튼 모양(크기 xl, 진한 회색). 링크에 씌운다 */
export const PRIMARY_LINK = cn(buttonVariants({ size: 'xl' }), PRIMARY_BUTTON, 'font-bold')

/** 시작 버튼이 갈 곳과 문구. 로그인 여부에 따라 페이지가 정한다 */
export type IntroStart = { to: string; header: string; hero: string }
