import { useQuery } from '@tanstack/react-query'
import { endOfDay } from 'date-fns'
import { useAuth } from '@/features/auth/context/auth-provider'
import { supabase } from '@/shared/lib/supabase'

/** Platform sidebar "Follow-ups": my pending follow-ups due today or overdue. */
export function GrowthFollowupsNavBadge() {
  const { userId } = useAuth()
  const { data: count } = useQuery({
    queryKey: ['growth', 'nav-due', userId],
    enabled: Boolean(userId),
    refetchInterval: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { count, error } = await supabase
        .schema('growth')
        .from('followups')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending')
        .eq('owner_id', userId!)
        .lte('due_at', endOfDay(new Date()).toISOString())
      if (error) throw error
      return count ?? 0
    },
  })
  if (!count) return null
  return (
    <span className="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
      {count > 99 ? '99+' : count}
    </span>
  )
}
