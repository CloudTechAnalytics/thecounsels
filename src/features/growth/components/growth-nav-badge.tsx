import { useQuery } from '@tanstack/react-query'
import { endOfDay } from 'date-fns'
import { useAuth } from '@/features/auth/context/auth-provider'
import { supabase } from '@/shared/lib/supabase'

/** Platform sidebar "Conversations": website chats waiting for a reply. */
export function GrowthChatsNavBadge() {
  const { data: count } = useQuery({
    queryKey: ['growth', 'nav-chats'],
    refetchInterval: 2 * 60_000,
    retry: false,
    queryFn: async () => {
      const { count, error } = await supabase
        .schema('growth')
        .from('webchat_sessions')
        .select('id', { count: 'exact', head: true })
        .in('status', ['handoff', 'lead_captured'])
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

/** Platform sidebar "Tasks": tasks given to me that are not finished. */
export function TeamTasksNavBadge() {
  const { userId } = useAuth()
  const { data: count } = useQuery({
    queryKey: ['growth', 'nav-tasks', userId],
    enabled: Boolean(userId),
    refetchInterval: 2 * 60_000,
    retry: false,
    queryFn: async () => {
      const { count, error } = await supabase
        .schema('growth')
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('assignee_id', userId!)
        .in('status', ['todo', 'in_progress'])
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
