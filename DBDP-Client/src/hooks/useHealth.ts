import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'

/** GET /api/health: 200(둘 다 UP), 503(하나라도 DOWN) 모두 본문에 상태가 담김 */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const { data, error } = await api.GET('/api/health')
      const body = data ?? error
      if (!body) throw new Error('health 응답이 비어 있음')
      return body
    },
    refetchInterval: 30_000,
    retry: false,
  })
}
