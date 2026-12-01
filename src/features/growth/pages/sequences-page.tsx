import * as React from 'react'
import { Link } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { ArrowDown, ArrowUp, ListOrdered, Plus, Search, Trash2, Users } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import type { SequenceRow, SequenceStepRow } from '@/shared/types/growth.types'
import {
  useDeleteSequence,
  useEnroll,
  useEnrollments,
  useLeads,
  useSaveSequence,
  useSequenceSteps,
  useSequences,
  useSetSequenceActive,
  useStopEnrollment,
} from '../hooks/use-growth'
import { STAGE_META, isOpenStage } from '../lib/constants'
import { Field } from '../components/growth-ui'

type Step = Omit<SequenceStepRow, 'id' | 'sequence_id'>
const CHANNEL: Record<Step['channel'], string> = { phone: 'Call', email: 'Email', whatsapp: 'WhatsApp', linkedin: 'LinkedIn', other: 'Other task' }
const blankStep = (day: number): Step => ({ position: 0, day_offset: day, channel: 'phone', title: '', auto_send: false, email_subject: null, email_body: null })

function EnrollDialog({ open, onOpenChange, sequence }: { open: boolean; onOpenChange: (o: boolean) => void; sequence: SequenceRow }) {
  const { data: leads = [] } = useLeads()
  const enroll = useEnroll()
  const [q, setQ] = React.useState('')
  const [picked, setPicked] = React.useState<Set<string>>(new Set())
  React.useEffect(() => { if (open) { setPicked(new Set()); setQ('') } }, [open])
  const open_ = leads.filter((l) => isOpenStage(l.stage) && !l.contact?.do_not_contact_at)
  const term = q.trim().toLowerCase()
  const rows = open_.filter((l) => !term || `${l.firm?.name} ${l.contact?.full_name ?? ''} ${l.tags.join(' ')} ${l.stage}`.toLowerCase().includes(term))
  const allOn = rows.length > 0 && rows.every((r) => picked.has(r.id))
  const submit = async () => {
    try {
      const r = await enroll.mutateAsync({ sequenceId: sequence.id, leadIds: [...picked] })
      toast.success(`${r.enrolled} lead${r.enrolled === 1 ? '' : 's'} added to "${sequence.name}"`, {
        description: r.skipped.length ? `${r.skipped.length} skipped: ${r.skipped.slice(0, 3).map((s) => `${s.firm} (${s.reason})`).join(', ')}${r.skipped.length > 3 ? '…' : ''}` : undefined,
      })
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not add them', { description: errorMessage(err) })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add leads to "{sequence.name}"</DialogTitle>
          <DialogDescription>Each lead gets every step as a follow-up, starting today. Leads already on a sequence are skipped.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search firm, contact, tag, stage" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={allOn}
            onChange={() => setPicked((p) => { const n = new Set(p); rows.forEach((r) => (allOn ? n.delete(r.id) : n.add(r.id))); return n })} />
          Select all shown ({rows.length})
        </label>
        <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
          {rows.map((l) => (
            <li key={l.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
                <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={picked.has(l.id)}
                  onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n })} />
                <span className="min-w-0 flex-1 truncate">{l.firm?.name}</span>
                <span className="text-xs text-muted-foreground">{STAGE_META[l.stage].label}</span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!picked.size} loading={enroll.isPending} onClick={submit}>Add {picked.size || ''} lead{picked.size === 1 ? '' : 's'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Editor({ sequence, onDeleted, onSaved }: { sequence: SequenceRow | null; onDeleted: () => void; onSaved: (id: string) => void }) {
  const { data: savedSteps = [], isLoading } = useSequenceSteps(sequence?.id)
  const save = useSaveSequence()
  const setActive = useSetSequenceActive()
  const del = useDeleteSequence()
  const { data: enrollments = [] } = useEnrollments({ sequenceId: sequence?.id })
  const stop = useStopEnrollment()
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [stopOnReply, setStopOnReply] = React.useState(true)
  const [steps, setSteps] = React.useState<Step[]>([])
  const [enrollOpen, setEnrollOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)

  React.useEffect(() => {
    setName(sequence?.name ?? 'New sequence')
    setDescription(sequence?.description ?? '')
    setStopOnReply(sequence?.stop_on_reply ?? true)
  }, [sequence])
  React.useEffect(() => {
    setSteps(sequence ? savedSteps.map(({ id: _id, sequence_id: _s, ...rest }) => rest) : [blankStep(0)])
  }, [savedSteps, sequence])

  const upd = (i: number, patch: Partial<Step>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const move = (i: number, d: -1 | 1) => setSteps((s) => { const n = [...s]; const t = n[i]; n[i] = n[i + d]; n[i + d] = t; return n })
  const running = enrollments.filter((e) => e.status === 'active')

  const submit = async () => {
    if (!name.trim()) return toast.error('Name the sequence')
    if (!steps.length) return toast.error('Add at least one step')
    for (const s of steps) {
      if (!s.title.trim()) return toast.error('Every step needs a short description')
      if (s.channel === 'email' && s.auto_send && (!s.email_subject?.trim() || !s.email_body?.trim())) return toast.error('Automatic emails need a subject and a message')
    }
    try {
      const sid = await save.mutateAsync({ id: sequence?.id, seq: { name, description, stop_on_reply: stopOnReply }, steps: [...steps].sort((a, b) => a.day_offset - b.day_offset) })
      toast.success('Sequence saved', { description: running.length ? 'Leads already on it keep the steps they were given.' : sequence ? undefined : 'Turn it on, then add leads.' })
      if (!sequence) onSaved(sid)
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }

  if (sequence && isLoading) return <Skeleton className="h-96" />
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <CardTitle className="text-base">{sequence ? 'Edit sequence' : 'New sequence'}</CardTitle>
          {sequence && (
            <div className="flex flex-wrap gap-2">
              <Badge variant={sequence.active ? 'success' : 'muted'} className="self-center">{sequence.active ? 'On' : 'Off'}</Badge>
              <Button size="sm" variant="outline" loading={setActive.isPending} onClick={() => setActive.mutate({ id: sequence.id, active: !sequence.active })}>
                {sequence.active ? 'Turn off' : 'Turn on'}
              </Button>
              <Button size="sm" disabled={!sequence.active} title={!sequence.active ? 'Turn it on first' : undefined} onClick={() => setEnrollOpen(true)}><Users className="h-4 w-4" /> Add leads</Button>
              <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Delete sequence" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" /></Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="What it is for"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={stopOnReply} onChange={(e) => setStopOnReply(e.target.checked)} />
            Stop as soon as they reply (recommended)
          </label>
          <p className="text-xs text-muted-foreground">It also stops automatically if the lead becomes a customer, is marked lost, or asks not to be contacted.</p>

          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={i} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <span className="mb-2 flex h-6 w-6 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary">{i + 1}</span>
                  <Field label="Day" className="w-20"><Input type="number" min={0} max={365} value={s.day_offset} onChange={(e) => upd(i, { day_offset: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })} /></Field>
                  <Field label="Type" className="w-36">
                    <Select value={s.channel} onValueChange={(v) => upd(i, { channel: v as Step['channel'], auto_send: v === 'email' ? s.auto_send : false })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{Object.entries(CHANNEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label="What to do" className="min-w-48 flex-1"><Input value={s.title} onChange={(e) => upd(i, { title: e.target.value })} placeholder="e.g. Call: did they see our email?" /></Field>
                  <div className="mb-0.5 flex gap-1">
                    <Button size="icon" variant="ghost" className="h-9 w-9" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-9 w-9" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))} aria-label="Remove step"><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </div>
                {s.channel === 'email' && (
                  <div className="mt-3 space-y-2 border-t pt-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={s.auto_send} onChange={(e) => upd(i, { auto_send: e.target.checked })} />
                      Send this email automatically on the day (otherwise it is a reminder for you to send)
                    </label>
                    <Input placeholder="Subject — {firm} and {first_name} are filled in" value={s.email_subject ?? ''} onChange={(e) => upd(i, { email_subject: e.target.value })} />
                    <Textarea rows={6} placeholder="Message" value={s.email_body ?? ''} onChange={(e) => upd(i, { email_body: e.target.value })} />
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => setSteps((s) => [...s, blankStep((s.at(-1)?.day_offset ?? 0) + 3)])}><Plus className="h-4 w-4" /> Add step</Button>
            <Button onClick={submit} loading={save.isPending}>Save sequence</Button>
          </div>
        </CardContent>
      </Card>

      {sequence && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Leads on this sequence</CardTitle></CardHeader>
          <CardContent>
            {enrollments.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody yet.</p>
            ) : (
              <ul className="divide-y">
                {enrollments.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0">
                      {e.lead ? <Link className="font-medium hover:text-primary" to={`/platform/growth/leads/${e.lead.id}`}>{e.lead.firm?.name}</Link> : '—'}
                      <span className="ml-2 text-xs text-muted-foreground">added {formatDistanceToNow(new Date(e.enrolled_at), { addSuffix: true })}{e.stop_reason ? ` · stopped: ${e.stop_reason}` : ''}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge variant={e.status === 'active' ? 'default' : e.status === 'completed' ? 'success' : 'muted'}>{e.status === 'active' ? 'running' : e.status}</Badge>
                      {e.status === 'active' && <Button size="sm" variant="ghost" loading={stop.isPending} onClick={() => stop.mutate(e.id)}>Stop</Button>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {sequence && <EnrollDialog open={enrollOpen} onOpenChange={setEnrollOpen} sequence={sequence} />}
      {sequence && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={`Delete "${sequence.name}"?`}
          description="Its steps are deleted. Follow-ups already created for leads stay on their leads."
          confirmLabel="Delete"
          destructive
          loading={del.isPending}
          onConfirm={async () => {
            try {
              await del.mutateAsync(sequence.id)
              setDeleting(false)
              onDeleted()
            } catch (err) {
              toast.error('Could not delete', { description: errorMessage(err) })
            }
          }}
        />
      )}
    </div>
  )
}

export function SequencesPage() {
  const { data: sequences = [], isLoading } = useSequences()
  const [selected, setSelected] = React.useState<string | 'new' | null>(null)
  const current = selected === 'new' ? null : sequences.find((s) => s.id === selected) ?? (selected === null ? sequences[0] ?? null : null)
  const showEditor = selected === 'new' || Boolean(current)
  return (
    <div>
      <PageHeader
        title="Sequences"
        description="Multi-step plans — for example call today, email on day 3, call again on day 7. Each step becomes a follow-up; it stops when they reply."
        actions={<Button onClick={() => setSelected('new')}><Plus className="h-4 w-4" /> New sequence</Button>}
      />
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : sequences.length === 0 && selected !== 'new' ? (
        <Card><EmptyState icon={ListOrdered} title="No sequences yet" description="Build your first multi-step plan." /></Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <Card className="h-fit">
            <ul className="divide-y">
              {sequences.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => setSelected(s.id)} className={cn('w-full px-4 py-3 text-left hover:bg-muted/40', current?.id === s.id && 'bg-primary/5')}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{s.name}</span>
                      <Badge variant={s.active ? 'success' : 'muted'}>{s.active ? 'On' : 'Off'}</Badge>
                    </span>
                    {s.description && <span className="mt-0.5 block text-xs text-muted-foreground">{s.description}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {showEditor && <Editor key={current?.id ?? 'new'} sequence={current} onDeleted={() => setSelected(null)} onSaved={(id) => setSelected(id)} />}
        </div>
      )}
    </div>
  )
}
