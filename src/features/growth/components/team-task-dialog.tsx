import * as React from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { Send, Trash2 } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { GrowthPriority, TeamTaskRow, TeamTaskStatus } from '@/shared/types/growth.types'
import { growthService } from '../services/growth.service'
import { useAddTaskComment, useDeleteTask, useGrowthCanAdmin, useLeads, usePlatformPeople, useSaveTask, useTaskComments } from '../hooks/use-growth'
import { PRIORITY_META, isOpenStage } from '../lib/constants'
import { Field, NONE, personName } from './growth-ui'

export const TASK_STATUS: Record<TeamTaskStatus, { label: string; variant: 'muted' | 'default' | 'success' | 'secondary' }> = {
  todo: { label: 'To do', variant: 'muted' },
  in_progress: { label: 'In progress', variant: 'default' },
  done: { label: 'Done', variant: 'success' },
  cancelled: { label: 'Cancelled', variant: 'secondary' },
}

const toLocal = (iso: string | null) => (iso ? format(new Date(iso), "yyyy-MM-dd'T'HH:mm") : '')

export function TeamTaskDialog({
  open,
  onOpenChange,
  task,
  defaultLeadId,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  task?: TeamTaskRow | null
  defaultLeadId?: string
}) {
  const { userId } = useAuth()
  const { data: people = [] } = usePlatformPeople()
  const { data: leads = [] } = useLeads()
  const { data: canAdmin } = useGrowthCanAdmin()
  const save = useSaveTask()
  const del = useDeleteTask()
  const { data: comments = [] } = useTaskComments(task?.id)
  const addComment = useAddTaskComment()
  const [f, setF] = React.useState({ title: '', description: '', assignee_id: '', due_at: '', priority: 'medium' as GrowthPriority, status: 'todo' as TeamTaskStatus, lead_id: null as string | null })
  const [comment, setComment] = React.useState('')
  const byId = new Map(people.map((p) => [p.id, p]))

  React.useEffect(() => {
    if (!open) return
    setComment('')
    setF(
      task
        ? { title: task.title, description: task.description ?? '', assignee_id: task.assignee_id, due_at: toLocal(task.due_at), priority: task.priority, status: task.status, lead_id: task.lead_id }
        : { title: '', description: '', assignee_id: '', due_at: '', priority: 'medium', status: 'todo', lead_id: defaultLeadId ?? null },
    )
  }, [open, task, defaultLeadId])

  const submit = async () => {
    if (!f.title.trim()) return toast.error('What needs doing?')
    if (!f.assignee_id) return toast.error('Choose who it is for')
    try {
      const id = await save.mutateAsync({
        id: task?.id,
        input: { ...f, due_at: f.due_at ? new Date(f.due_at).toISOString() : null, ...(task ? {} : { created_by: userId }) },
      })
      const reassigned = !task || task.assignee_id !== f.assignee_id
      if (reassigned) void growthService.notifyTask(id, 'assigned')
      if (task && f.status === 'done' && task.status !== 'done') void growthService.notifyTask(id, 'done')
      toast.success(task ? 'Task updated' : `Task given to ${personName(byId.get(f.assignee_id))}`, {
        description: reassigned && f.assignee_id !== userId ? 'They have been emailed.' : undefined,
      })
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not save the task', { description: errorMessage(err) })
    }
  }

  const sendComment = async () => {
    if (!task || !userId || !comment.trim()) return
    try {
      await addComment.mutateAsync({ taskId: task.id, body: comment, authorId: userId })
      void growthService.notifyTask(task.id, 'comment', comment.trim())
      setComment('')
    } catch (err) {
      toast.error('Could not add the comment', { description: errorMessage(err) })
    }
  }

  const canDelete = task && (task.created_by === userId || canAdmin)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{task ? 'Task' : 'Give a task'}</DialogTitle>
          <DialogDescription>
            {task
              ? `Given by ${personName(task.created_by ? byId.get(task.created_by) : null)} ${formatDistanceToNow(new Date(task.created_at), { addSuffix: true })}`
              : 'The person you choose gets an email with a link to it.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="What needs doing *" className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus={!task} /></Field>
          <Field label="Details" className="sm:col-span-2"><Textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="For *">
            <Select value={f.assignee_id || NONE} onValueChange={(v) => setF({ ...f, assignee_id: v === NONE ? '' : v })}>
              <SelectTrigger><SelectValue placeholder="Choose a person" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Choose a person</SelectItem>
                {people.map((p) => <SelectItem key={p.id} value={p.id}>{personName(p)}{p.id === userId ? ' (me)' : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Due"><Input type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} /></Field>
          <Field label="Priority">
            <Select value={f.priority} onValueChange={(v) => setF({ ...f, priority: v as GrowthPriority })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(PRIORITY_META).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {task && (
            <Field label="Status">
              <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as TeamTaskStatus })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(TASK_STATUS).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          <Field label="About a lead (optional)" className="sm:col-span-2">
            <Select value={f.lead_id ?? NONE} onValueChange={(v) => setF({ ...f, lead_id: v === NONE ? null : v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value={NONE}>Not about a particular lead</SelectItem>
                {leads.filter((l) => isOpenStage(l.stage) || l.id === f.lead_id).map((l) => <SelectItem key={l.id} value={l.id}>{l.firm?.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>

        {task && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-sm font-medium">Comments</p>
            {comments.length === 0 && <p className="text-xs text-muted-foreground">No comments yet.</p>}
            <ul className="max-h-48 space-y-2 overflow-y-auto">
              {comments.map((c) => (
                <li key={c.id} className="rounded-md bg-muted/40 px-3 py-2 text-sm">
                  <p className="whitespace-pre-wrap">{c.body}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{personName(c.author_id ? byId.get(c.author_id) : null)} · {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</p>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Input value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void sendComment()} placeholder="Add a comment (they are emailed)" />
              <Button size="icon" variant="outline" aria-label="Send comment" loading={addComment.isPending} onClick={() => void sendComment()}><Send className="h-4 w-4" /></Button>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {canDelete ? (
            <Button variant="ghost" className="text-destructive hover:text-destructive" loading={del.isPending} onClick={async () => {
              try { await del.mutateAsync(task!.id); toast.success('Task deleted'); onOpenChange(false) } catch (err) { toast.error('Could not delete', { description: errorMessage(err) }) }
            }}><Trash2 className="h-4 w-4" /> Delete</Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={submit} loading={save.isPending}>{task ? 'Save' : 'Give task'}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
