import * as React from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, isPast } from 'date-fns'
import { ClipboardList, Plus } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { initialsOf } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import type { TeamTaskRow } from '@/shared/types/growth.types'
import { growthService } from '../services/growth.service'
import { usePlatformPeople, useSaveTask, useTeamTasks } from '../hooks/use-growth'
import { PRIORITY_META } from '../lib/constants'
import { Segmented, personName } from '../components/growth-ui'
import { TeamTaskDialog } from '../components/team-task-dialog'

type Scope = 'mine' | 'given' | 'all'

/** Platform team tasks: give a colleague something to do, track it to done. */
export function TeamTasksPage() {
  const { userId } = useAuth()
  const [params, setParams] = useSearchParams()
  const { data: tasks = [], isLoading, error } = useTeamTasks()
  const { data: people = [] } = usePlatformPeople()
  const save = useSaveTask()
  const [scope, setScope] = React.useState<Scope>('mine')
  const [showDone, setShowDone] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const openId = params.get('task')
  const open = tasks.find((t) => t.id === openId) ?? null
  const byId = new Map(people.map((p) => [p.id, p]))

  const inScope = tasks.filter((t) => (scope === 'mine' ? t.assignee_id === userId : scope === 'given' ? t.created_by === userId : true))
  const openTasks = inScope.filter((t) => t.status === 'todo' || t.status === 'in_progress')
  const closed = inScope.filter((t) => t.status === 'done' || t.status === 'cancelled')
  const rows = [...openTasks].sort((a, b) => (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999'))
  const mineOpen = tasks.filter((t) => t.assignee_id === userId && (t.status === 'todo' || t.status === 'in_progress')).length

  const toggleDone = async (t: TeamTaskRow) => {
    const done = t.status !== 'done'
    try {
      await save.mutateAsync({ id: t.id, input: { title: t.title, assignee_id: t.assignee_id, status: done ? 'done' : 'todo' } })
      if (done) void growthService.notifyTask(t.id, 'done')
      toast.success(done ? 'Marked done' : 'Reopened')
    } catch (err) {
      toast.error('Could not update', { description: errorMessage(err) })
    }
  }

  const Row = ({ t }: { t: TeamTaskRow & { lead: { id: string; firm: { name: string } | null } | null } }) => {
    const overdue = t.due_at && t.status !== 'done' && isPast(new Date(t.due_at))
    const assignee = byId.get(t.assignee_id)
    return (
      <li className="flex items-start gap-3 px-4 py-3.5">
        <input
          type="checkbox"
          aria-label={t.status === 'done' ? 'Reopen' : 'Mark done'}
          className="mt-1 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
          checked={t.status === 'done'}
          onChange={() => void toggleDone(t)}
        />
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setParams({ task: t.id }, { replace: true })}>
          <p className={cn('font-medium leading-snug', t.status === 'done' && 'text-muted-foreground line-through')}>{t.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {t.status === 'in_progress' && <Badge variant="default">In progress</Badge>}
            {t.priority !== 'medium' && <Badge variant={PRIORITY_META[t.priority].variant}>{PRIORITY_META[t.priority].label}</Badge>}
            {t.due_at && <span className={cn(overdue && 'font-medium text-destructive')}>Due {format(new Date(t.due_at), 'EEE d MMM, HH:mm')}{overdue ? ' · overdue' : ''}</span>}
            {t.lead?.firm && <span>· {t.lead.firm.name}</span>}
            {scope !== 'mine' && <span>· for {personName(assignee)}</span>}
            {scope === 'mine' && t.created_by && t.created_by !== userId && <span>· from {personName(byId.get(t.created_by))}</span>}
          </div>
        </button>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground" title={personName(assignee)}>
          {initialsOf(personName(assignee))}
        </span>
      </li>
    )
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tasks"
        description="Give someone on the CloudTech team something to do, and see it through to done."
        actions={<Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> Give a task</Button>}
      />
      <Segmented
        value={scope}
        onChange={setScope}
        options={[
          { value: 'mine', label: 'My tasks', count: mineOpen || undefined },
          { value: 'given', label: 'I gave' },
          { value: 'all', label: 'Everyone' },
        ]}
      />
      {error ? (
        <Card className="p-6 text-sm text-destructive">Could not load tasks: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <Skeleton className="h-48" />
      ) : rows.length === 0 && closed.length === 0 ? (
        <Card>
          <EmptyState
            icon={ClipboardList}
            title={scope === 'mine' ? 'Nothing on your plate' : 'No tasks yet'}
            description={scope === 'mine' ? 'Tasks people give you will show here.' : 'Give a task to someone on the team.'}
          />
        </Card>
      ) : (
        <>
          <Card>
            <ul className="divide-y">
              {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">All done here.</li>}
              {rows.map((t) => <Row key={t.id} t={t} />)}
            </ul>
          </Card>
          {closed.length > 0 && (
            <div>
              <button type="button" className="text-sm text-muted-foreground hover:underline" onClick={() => setShowDone(!showDone)}>
                {showDone ? 'Hide' : 'Show'} {closed.length} finished
              </button>
              {showDone && (
                <Card className="mt-2">
                  <ul className="divide-y">{closed.map((t) => <Row key={t.id} t={t} />)}</ul>
                </Card>
              )}
            </div>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Tasks can be given to anyone with a Platform account. To add a colleague, go to <Link className="text-primary hover:underline" to="/platform/users">Platform Users</Link>.
      </p>

      <TeamTaskDialog open={creating} onOpenChange={setCreating} />
      <TeamTaskDialog open={Boolean(open)} onOpenChange={(o) => !o && setParams({}, { replace: true })} task={open} />
    </div>
  )
}
