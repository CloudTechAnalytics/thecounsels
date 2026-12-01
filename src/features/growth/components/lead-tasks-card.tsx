import * as React from 'react'
import { format } from 'date-fns'
import { ClipboardList, Plus } from 'lucide-react'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { usePlatformPeople, useTeamTasks } from '../hooks/use-growth'
import { personName } from './growth-ui'
import { TASK_STATUS, TeamTaskDialog } from './team-task-dialog'

/** On a lead: tasks given to the team about this firm, and "Give a task". */
export function LeadTasksCard({ leadId }: { leadId: string }) {
  const { data: tasks = [] } = useTeamTasks()
  const { data: people = [] } = usePlatformPeople()
  const [creating, setCreating] = React.useState(false)
  const [openId, setOpenId] = React.useState<string | null>(null)
  const mine = tasks.filter((t) => t.lead_id === leadId)
  const byId = new Map(people.map((p) => [p.id, p]))
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><ClipboardList className="h-4 w-4 text-primary" /> Team tasks</CardTitle>
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> Give a task</Button>
      </CardHeader>
      <CardContent>
        {mine.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tasks about this firm.</p>
        ) : (
          <ul className="divide-y">
            {mine.map((t) => (
              <li key={t.id}>
                <button type="button" className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm" onClick={() => setOpenId(t.id)}>
                  <span className="min-w-0">
                    <span className={t.status === 'done' ? 'text-muted-foreground line-through' : 'font-medium'}>{t.title}</span>
                    <span className="block text-xs text-muted-foreground">for {personName(byId.get(t.assignee_id))}{t.due_at ? ` · due ${format(new Date(t.due_at), 'd MMM')}` : ''}</span>
                  </span>
                  <Badge variant={TASK_STATUS[t.status].variant}>{TASK_STATUS[t.status].label}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <TeamTaskDialog open={creating} onOpenChange={setCreating} defaultLeadId={leadId} />
      <TeamTaskDialog open={Boolean(openId)} onOpenChange={(o) => !o && setOpenId(null)} task={mine.find((t) => t.id === openId) ?? null} />
    </Card>
  )
}
