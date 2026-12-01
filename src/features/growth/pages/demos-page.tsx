import * as React from 'react'
import { Link } from 'react-router-dom'
import { format, isPast } from 'date-fns'
import { CalendarDays, Plus } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { Badge, type BadgeProps } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { DemoBookingRow, DemoStatus } from '@/shared/types/growth.types'
import { useDemos, useLeads, usePlatformPeople, useSaveDemo } from '../hooks/use-growth'
import { Field, NONE, OwnerSelect, Segmented, personName } from '../components/growth-ui'
import { isOpenStage } from '../lib/constants'

export const DEMO_STATUS: Record<DemoStatus, { label: string; variant: BadgeProps['variant'] }> = {
  requested: { label: 'Requested', variant: 'warning' },
  scheduled: { label: 'Scheduled', variant: 'default' },
  completed: { label: 'Completed', variant: 'success' },
  no_show: { label: 'No-show', variant: 'destructive' },
  cancelled: { label: 'Cancelled', variant: 'muted' },
}
const SOURCE_LABEL: Record<DemoBookingRow['source'], string> = {
  website_chat: 'Website chat', manual: 'Added by staff', email: 'Email', whatsapp: 'WhatsApp', other: 'Other',
}

const toLocal = (iso: string | null) => (iso ? format(new Date(iso), "yyyy-MM-dd'T'HH:mm") : '')

export function DemoDialog({
  open,
  onOpenChange,
  demo,
  leadId,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  demo?: DemoBookingRow | null
  leadId?: string
}) {
  const save = useSaveDemo()
  const { data: people = [] } = usePlatformPeople()
  const { data: leads = [] } = useLeads()
  const [f, setF] = React.useState({ lead_id: '', status: 'scheduled' as DemoStatus, scheduled_at: '', presenter_id: null as string | null, preferred_time: '', notes: '', outcome: '' })
  React.useEffect(() => {
    if (!open) return
    setF(
      demo
        ? { lead_id: demo.lead_id, status: demo.status, scheduled_at: toLocal(demo.scheduled_at), presenter_id: demo.presenter_id, preferred_time: demo.preferred_time ?? '', notes: demo.notes ?? '', outcome: demo.outcome ?? '' }
        : { lead_id: leadId ?? '', status: 'scheduled', scheduled_at: '', presenter_id: null, preferred_time: '', notes: '', outcome: '' },
    )
  }, [open, demo, leadId])
  const submit = async () => {
    if (!f.lead_id) return toast.error('Choose the lead')
    if (f.status === 'scheduled' && !f.scheduled_at) return toast.error('Set the date and time')
    try {
      await save.mutateAsync({
        id: demo?.id,
        input: { ...f, scheduled_at: f.scheduled_at ? new Date(f.scheduled_at).toISOString() : null, ...(demo ? {} : { source: 'manual' as const }) },
      })
      toast.success('Demo saved')
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{demo ? 'Demo' : 'Add a demo'}</DialogTitle>
          <DialogDescription>Track the demo from request to outcome. Calendar invites are still sent by you.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!demo && !leadId && (
            <Field label="Lead" className="sm:col-span-2">
              <Select value={f.lead_id || NONE} onValueChange={(v) => setF({ ...f, lead_id: v === NONE ? '' : v })}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Choose a lead</SelectItem>
                  {leads.filter((l) => isOpenStage(l.stage)).map((l) => <SelectItem key={l.id} value={l.id}>{l.firm?.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Status">
            <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as DemoStatus })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(DEMO_STATUS).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Date and time"><Input type="datetime-local" value={f.scheduled_at} onChange={(e) => setF({ ...f, scheduled_at: e.target.value })} /></Field>
          <Field label="Presenter"><OwnerSelect value={f.presenter_id} onChange={(v) => setF({ ...f, presenter_id: v })} people={people} /></Field>
          <Field label="Their preferred time"><Input value={f.preferred_time} onChange={(e) => setF({ ...f, preferred_time: e.target.value })} /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          {(f.status === 'completed' || f.status === 'no_show' || demo?.outcome) && (
            <Field label="Outcome / next step" className="sm:col-span-2"><Textarea rows={2} value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} /></Field>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type Tab = 'upcoming' | 'requested' | 'past'

export function DemosPage() {
  const { data: demos = [], isLoading, error } = useDemos()
  const { data: people = [] } = usePlatformPeople()
  const [tab, setTab] = React.useState<Tab>('requested')
  const [editing, setEditing] = React.useState<DemoBookingRow | null>(null)
  const [open, setOpen] = React.useState(false)
  const byId = new Map(people.map((p) => [p.id, p]))
  const groups: Record<Tab, typeof demos> = {
    requested: demos.filter((d) => d.status === 'requested'),
    upcoming: demos.filter((d) => d.status === 'scheduled').sort((a, b) => (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? '')),
    past: demos.filter((d) => ['completed', 'no_show', 'cancelled'].includes(d.status)),
  }
  const rows = groups[tab]
  return (
    <div>
      <PageHeader
        title="Demo Bookings"
        description="Demo requests from the website and demos you arrange yourself."
        actions={<Button onClick={() => { setEditing(null); setOpen(true) }}><Plus className="h-4 w-4" /> Add demo</Button>}
      />
      <div className="mb-4">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'requested', label: 'Requested', count: groups.requested.length },
            { value: 'upcoming', label: 'Scheduled', count: groups.upcoming.length },
            { value: 'past', label: 'Past' },
          ]}
        />
      </div>
      {error ? (
        <Card className="p-6 text-sm text-destructive">Could not load demos: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <Skeleton className="h-48" />
      ) : demos.length === 0 ? (
        <Card><EmptyState icon={CalendarDays} title="No demos yet" description="Demo requests from the website chat land here automatically." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Firm</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>When</TableHead>
                <TableHead>Presenter</TableHead>
                <TableHead>Source</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">Nothing here.</TableCell></TableRow>}
              {rows.map((d) => (
                <TableRow key={d.id} className="cursor-pointer" onClick={() => { setEditing(d); setOpen(true) }}>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    {d.lead ? <Link className="font-medium hover:text-primary" to={`/platform/growth/leads/${d.lead.id}`}>{d.lead.firm?.name}</Link> : '—'}
                  </TableCell>
                  <TableCell><Badge variant={DEMO_STATUS[d.status].variant}>{DEMO_STATUS[d.status].label}</Badge></TableCell>
                  <TableCell className={`text-sm ${d.status === 'scheduled' && d.scheduled_at && isPast(new Date(d.scheduled_at)) ? 'font-medium text-destructive' : ''}`}>
                    {d.scheduled_at ? format(new Date(d.scheduled_at), 'EEE d MMM, HH:mm') : d.preferred_time ? `Prefers: ${d.preferred_time}` : '—'}
                  </TableCell>
                  <TableCell className="text-sm">{d.presenter_id ? personName(byId.get(d.presenter_id)) : '—'}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{SOURCE_LABEL[d.source]}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <DemoDialog open={open} onOpenChange={setOpen} demo={editing} />
    </div>
  )
}
