import * as React from 'react'
import { Link } from 'react-router-dom'
import { format, isPast, isToday } from 'date-fns'
import { CalendarCheck2, Check, X } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import { useBulkFollowupStatus, useFollowups, usePlatformPeople, useSetFollowupStatus } from '../hooks/use-growth'
import { CHANNEL_LABEL, PRIORITY_META } from '../lib/constants'
import { Segmented, StageBadge, personName } from '../components/growth-ui'
import { FollowupFormDialog } from '../components/record-dialogs'
import type { FollowupWithRefs } from '../types'

type Tab = 'overdue' | 'today' | 'upcoming' | 'done'

export function FollowupsPage() {
  const { userId } = useAuth()
  const { data: all = [], isLoading, error } = useFollowups()
  const { data: people = [] } = usePlatformPeople()
  const setStatus = useSetFollowupStatus()
  const bulk = useBulkFollowupStatus()
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [scope, setScope] = React.useState<'mine' | 'all'>('mine')
  const [editing, setEditing] = React.useState<FollowupWithRefs | null>(null)
  const peopleById = React.useMemo(() => new Map(people.map((p) => [p.id, p])), [people])

  const scoped = all.filter((f) => scope === 'all' || f.owner_id === userId)
  const groups: Record<Tab, FollowupWithRefs[]> = {
    overdue: scoped.filter((f) => f.status === 'pending' && isPast(new Date(f.due_at)) && !isToday(new Date(f.due_at))),
    today: scoped.filter((f) => f.status === 'pending' && isToday(new Date(f.due_at))),
    upcoming: scoped.filter((f) => f.status === 'pending' && !isPast(new Date(f.due_at)) && !isToday(new Date(f.due_at))),
    done: scoped.filter((f) => f.status !== 'pending').sort((a, b) => (b.completed_at ?? b.updated_at).localeCompare(a.completed_at ?? a.updated_at)).slice(0, 100),
  }
  const defaultTab: Tab = groups.overdue.length ? 'overdue' : 'today'
  const [tab, setTab] = React.useState<Tab | null>(null)
  const active = tab ?? defaultTab
  const rows = groups[active]
  const pendingIds = rows.filter((f) => f.status === 'pending').map((f) => f.id)
  const chosen = pendingIds.filter((id) => selected.has(id))
  const allChosen = pendingIds.length > 0 && chosen.length === pendingIds.length
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const markChosen = async (status: 'done' | 'skipped') => {
    try {
      await bulk.mutateAsync({ ids: chosen, status })
      toast.success(`${chosen.length} follow-up${chosen.length === 1 ? '' : 's'} ${status === 'done' ? 'marked done' : 'skipped'}`)
      setSelected(new Set())
    } catch (err) {
      toast.error('Could not update', { description: errorMessage(err) })
    }
  }

  const act = async (f: FollowupWithRefs, status: 'done' | 'skipped') => {
    try {
      await setStatus.mutateAsync({ id: f.id, status })
      toast.success(status === 'done' ? 'Done — logged on the lead' : 'Skipped')
    } catch (err) {
      toast.error('Could not update', { description: errorMessage(err) })
    }
  }

  return (
    <div>
      <PageHeader title="Follow-ups" description="Every next step, so no prospect goes quiet by accident. Reminders only — nothing is sent for you." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          value={active}
          onChange={setTab}
          options={[
            { value: 'overdue', label: 'Overdue', count: groups.overdue.length },
            { value: 'today', label: 'Today', count: groups.today.length },
            { value: 'upcoming', label: 'Upcoming', count: groups.upcoming.length },
            { value: 'done', label: 'Done' },
          ]}
        />
        <Select value={scope} onValueChange={(v) => setScope(v as 'mine' | 'all')}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="mine">Mine</SelectItem>
            <SelectItem value="all">Everyone's</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <Card className="p-6 text-sm text-destructive">Could not load follow-ups: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <Skeleton className="h-64" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarCheck2}
            title={active === 'overdue' ? 'Nothing overdue' : active === 'today' ? 'Nothing due today' : active === 'upcoming' ? 'Nothing scheduled' : 'Nothing completed yet'}
            description={active === 'upcoming' ? 'Schedule follow-ups from a lead.' : undefined}
            action={active === 'upcoming' ? { label: 'Open the pipeline', to: '/platform/growth/pipeline' } : undefined}
          />
        </Card>
      ) : (
        <Card>
          {pendingIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={allChosen}
                  onChange={() => setSelected(allChosen ? new Set() : new Set(pendingIds))} />
                {chosen.length ? `${chosen.length} selected` : 'Select all'}
              </label>
              {chosen.length > 0 && (
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" loading={bulk.isPending} onClick={() => markChosen('skipped')}>Skip</Button>
                  <Button size="sm" loading={bulk.isPending} onClick={() => markChosen('done')}><Check className="h-4 w-4" /> Mark {chosen.length} done</Button>
                </div>
              )}
            </div>
          )}
          <ul className="divide-y">
            {rows.map((f) => {
              const overdue = f.status === 'pending' && isPast(new Date(f.due_at))
              return (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  {f.status === 'pending' && (
                    <input type="checkbox" aria-label={`Select ${f.title}`} className="h-4 w-4 accent-[hsl(var(--primary))]" checked={selected.has(f.id)} onChange={() => toggle(f.id)} />
                  )}
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(f)}>
                    <p className={cn('text-sm font-medium', f.status !== 'pending' && 'text-muted-foreground line-through')}>{f.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {CHANNEL_LABEL[f.channel]}
                      {f.contact && ` · ${f.contact.full_name}`}
                      {scope === 'all' && ` · ${personName(f.owner_id ? peopleById.get(f.owner_id) : null)}`}
                    </p>
                  </button>
                  {f.lead && (
                    <Link to={`/platform/growth/leads/${f.lead.id}`} className="flex items-center gap-2 text-sm hover:text-primary">
                      {f.lead.firm?.name}
                      <StageBadge stage={f.lead.stage} />
                    </Link>
                  )}
                  <div className="flex items-center gap-2">
                    {f.auto_send && f.status === 'pending' && <Badge variant={f.send_error ? 'destructive' : 'default'} title={f.send_error ?? `Sends to ${f.email_to}`}>{f.send_error ? 'Send failed' : 'Auto-send'}</Badge>}
                    {f.sent_at && <Badge variant="success">Sent automatically</Badge>}
                    {f.priority !== 'medium' && <Badge variant={PRIORITY_META[f.priority].variant}>{PRIORITY_META[f.priority].label}</Badge>}
                    <span className={cn('w-32 text-right text-sm tabular-nums', overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                      {format(new Date(f.status === 'pending' ? f.due_at : f.completed_at ?? f.updated_at), isToday(new Date(f.due_at)) ? "'Today' HH:mm" : 'EEE d MMM')}
                    </span>
                    {f.status === 'pending' ? (
                      <>
                        <Button size="sm" variant="outline" onClick={() => act(f, 'done')}><Check className="h-4 w-4" /> Done</Button>
                        <Button size="icon" variant="ghost" className="h-9 w-9" title="Skip" onClick={() => act(f, 'skipped')}><X className="h-4 w-4" /></Button>
                      </>
                    ) : (
                      <Badge variant="muted">{f.status}</Badge>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {editing && (
        <FollowupFormDialog open onOpenChange={(o) => !o && setEditing(null)} leadId={editing.lead_id} followup={editing} />
      )}
    </div>
  )
}
