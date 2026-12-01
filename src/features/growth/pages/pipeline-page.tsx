import * as React from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { format, formatDistanceToNow, isPast } from 'date-fns'
import { Plus, Search, Upload, MoreHorizontal, CalendarClock, Users } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { ExportButton } from '@/shared/components/export-button'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Input } from '@/shared/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/shared/components/ui/dropdown-menu'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { initialsOf } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import type { GrowthLostReason, GrowthSource, GrowthStage } from '@/shared/types/growth.types'
import { useLeads, useLinkedSubscriptions, usePlatformPeople, useUpdateLead } from '../hooks/use-growth'
import { ALL_STAGES, PIPELINE_STAGES, SOURCES, SOURCE_LABEL, STAGE_META, countryName, isOpenStage } from '../lib/constants'
import { LeadFormDialog } from '../components/lead-form-dialog'
import { ImportDialog } from '../components/import-dialog'
import { LostReasonDialog } from '../components/record-dialogs'
import { ScorePill, Segmented, StageBadge, personName } from '../components/growth-ui'
import type { LeadWithRefs, LinkedSubscription, PlatformPerson } from '../types'

type View = 'board' | 'table'
type Sort = 'updated' | 'score' | 'followup' | 'created'

const SUB_LABEL: Record<string, { label: string; variant: 'success' | 'warning' | 'muted' | 'destructive' }> = {
  trialing: { label: 'On trial', variant: 'warning' },
  active: { label: 'Paying', variant: 'success' },
  past_due: { label: 'Past due', variant: 'destructive' },
  expired: { label: 'Trial expired', variant: 'muted' },
  cancelled: { label: 'Cancelled', variant: 'muted' },
  awaiting_payment: { label: 'Awaiting payment', variant: 'warning' },
}

export function SignupBadge({ sub }: { sub: LinkedSubscription | undefined }) {
  if (!sub) return null
  const m = SUB_LABEL[sub.status] ?? { label: sub.status, variant: 'muted' as const }
  return <Badge variant={m.variant} title={sub.plan_name ? `Signed up · ${sub.plan_name}` : 'Signed up'}>{m.label}</Badge>
}

function LeadCard({
  lead,
  owner,
  sub,
  onMove,
}: {
  lead: LeadWithRefs
  owner: PlatformPerson | undefined
  sub: LinkedSubscription | undefined
  onMove: (lead: LeadWithRefs, stage: GrowthStage) => void
}) {
  const overdue = lead.next_followup_at && isPast(new Date(lead.next_followup_at))
  return (
    <Card
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/lead', lead.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      className="cursor-grab space-y-2 p-3 active:cursor-grabbing"
    >
      <div className="flex items-start justify-between gap-2">
        <Link to={`/platform/growth/leads/${lead.id}`} className="min-w-0 text-sm font-medium leading-snug hover:text-primary">
          {lead.firm?.name ?? 'Unknown firm'}
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-muted" aria-label={`Move ${lead.firm?.name ?? 'lead'}`}>
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Move to</DropdownMenuLabel>
            {ALL_STAGES.filter((s) => s !== lead.stage).map((s) => (
              <DropdownMenuItem key={s} onSelect={() => onMove(lead, s)}>
                {STAGE_META[s].label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {lead.contact && (
        <p className="truncate text-xs text-muted-foreground">
          {lead.contact.full_name}
          {lead.contact.job_title ? ` · ${lead.contact.job_title}` : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <ScorePill score={lead.score} breakdown={lead.score_breakdown} />
        <SignupBadge sub={sub} />
        {lead.next_followup_at && (
          <span className={cn('inline-flex items-center gap-1 text-xs', overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>
            <CalendarClock className="h-3 w-3" />
            {format(new Date(lead.next_followup_at), 'd MMM')}
          </span>
        )}
        <span
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground"
          title={`Owner: ${personName(owner)}`}
        >
          {owner ? initialsOf(personName(owner)) : '—'}
        </span>
      </div>
    </Card>
  )
}

export function PipelinePage() {
  const navigate = useNavigate()
  const { userId } = useAuth()
  const [params, setParams] = useSearchParams()
  const { data: leads = [], isLoading, isError, error } = useLeads()
  const { data: people = [] } = usePlatformPeople()
  const subs = useLinkedSubscriptions(leads.map((l) => l.organization_id).filter((x): x is string => Boolean(x)))
  const update = useUpdateLead()

  // Phones open on the list (the board needs a wide screen); desktop opens on the board.
  const isPhone = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
  const view = (params.get('view') as View) || (isPhone ? 'table' : 'board')
  const setView = (v: View) => setParams((p) => { p.set('view', v); return p }, { replace: true })
  const [search, setSearch] = React.useState('')
  const [owner, setOwner] = React.useState('all')
  const [source, setSource] = React.useState<GrowthSource | 'all'>('all')
  const [stage, setStage] = React.useState<GrowthStage | 'open' | 'all'>('open')
  const [minScore, setMinScore] = React.useState(0)
  const [sort, setSort] = React.useState<Sort>('updated')
  const [creating, setCreating] = React.useState(params.get('new') === '1')
  const [importing, setImporting] = React.useState(false)
  const [losing, setLosing] = React.useState<LeadWithRefs | null>(null)
  const [dragOver, setDragOver] = React.useState<GrowthStage | null>(null)

  const peopleById = React.useMemo(() => new Map(people.map((p) => [p.id, p])), [people])
  const subByOrg = React.useMemo(() => new Map((subs.data ?? []).map((s) => [s.organization_id, s])), [subs.data])

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    const out = leads.filter((l) => {
      if (owner === 'me' && l.owner_id !== userId) return false
      if (owner === 'none' && l.owner_id) return false
      if (owner !== 'all' && owner !== 'me' && owner !== 'none' && l.owner_id !== owner) return false
      if (source !== 'all' && l.source !== source) return false
      if (l.score < minScore) return false
      if (view === 'table') {
        if (stage === 'open' && !isOpenStage(l.stage)) return false
        if (stage !== 'open' && stage !== 'all' && l.stage !== stage) return false
      }
      if (!q) return true
      return [l.firm?.name, l.contact?.full_name, l.contact?.email, l.firm?.city, l.source_detail, ...l.tags]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    })
    const by: Record<Sort, (a: LeadWithRefs, b: LeadWithRefs) => number> = {
      updated: (a, b) => b.updated_at.localeCompare(a.updated_at),
      created: (a, b) => b.created_at.localeCompare(a.created_at),
      score: (a, b) => b.score - a.score,
      followup: (a, b) => (a.next_followup_at ?? '9999').localeCompare(b.next_followup_at ?? '9999'),
    }
    return out.sort(by[sort])
  }, [leads, search, owner, source, minScore, stage, sort, view, userId])

  const closedCounts = React.useMemo(
    () => ({ lost: filtered.filter((l) => l.stage === 'lost').length, disqualified: filtered.filter((l) => l.stage === 'disqualified').length }),
    [filtered],
  )

  const move = async (lead: LeadWithRefs, to: GrowthStage) => {
    if (lead.stage === to) return
    if (to === 'lost') return setLosing(lead)
    try {
      await update.mutateAsync({ id: lead.id, patch: { stage: to } })
      toast.success(`${lead.firm?.name ?? 'Lead'} → ${STAGE_META[to].label}`)
    } catch (err) {
      toast.error('Could not move the lead', { description: errorMessage(err) })
    }
  }

  const confirmLost = async (reason: GrowthLostReason, note: string) => {
    if (!losing) return
    try {
      await update.mutateAsync({ id: losing.id, patch: { stage: 'lost', lost_reason: reason, lost_note: note || null } })
      toast.success(`${losing.firm?.name ?? 'Lead'} marked lost`)
      setLosing(null)
    } catch (err) {
      toast.error('Could not update', { description: errorMessage(err) })
    }
  }

  const onDrop = (e: React.DragEvent, to: GrowthStage) => {
    e.preventDefault()
    setDragOver(null)
    const id = e.dataTransfer.getData('text/lead')
    const lead = leads.find((l) => l.id === id)
    if (lead) void move(lead, to)
  }
  const dropProps = (s: GrowthStage) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('text/lead')) {
        e.preventDefault()
        setDragOver(s)
      }
    },
    onDragLeave: () => setDragOver((d) => (d === s ? null : d)),
    onDrop: (e: React.DragEvent) => onDrop(e, s),
  })

  const exportRows = filtered.map((l) => ({
    Firm: l.firm?.name ?? '',
    Country: l.firm?.country ? countryName(l.firm.country) : '',
    City: l.firm?.city ?? '',
    Contact: l.contact?.full_name ?? '',
    'Job title': l.contact?.job_title ?? '',
    Email: l.contact?.email ?? '',
    Phone: l.contact?.phone ?? '',
    Stage: STAGE_META[l.stage].label,
    Score: l.score,
    Owner: l.owner_id ? personName(peopleById.get(l.owner_id)) : '',
    Source: SOURCE_LABEL[l.source],
    'Source detail': l.source_detail ?? '',
    'Next follow-up': l.next_followup_at ? format(new Date(l.next_followup_at), 'yyyy-MM-dd HH:mm') : '',
    'Last interaction': l.last_interaction_at ? format(new Date(l.last_interaction_at), 'yyyy-MM-dd') : '',
    Tags: l.tags.join('; '),
    'Pain points': l.pain_points.join('; '),
    Created: format(new Date(l.created_at), 'yyyy-MM-dd'),
  }))

  return (
    <div>
      <PageHeader
        title="Lead Pipeline"
        description="Every sales opportunity, from first research to paying customer."
        actions={
          <div className="flex flex-wrap gap-2">
            <span className="hidden sm:inline-flex"><ExportButton filename="counsel-growth-leads" sheets={[{ name: 'Leads', rows: exportRows }]} disabled={!exportRows.length} /></span>
            <Button variant="outline" onClick={() => setImporting(true)}><Upload className="h-4 w-4" /> Import</Button>
            <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New lead</Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'board', label: 'Board' },
            { value: 'table', label: 'Table' },
          ]}
        />
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search firm, contact, email, tag" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={owner} onValueChange={setOwner}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All owners</SelectItem>
            <SelectItem value="me">Mine</SelectItem>
            <SelectItem value="none">Unassigned</SelectItem>
            {people.map((p) => <SelectItem key={p.id} value={p.id}>{personName(p)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={source} onValueChange={(v) => setSource(v as GrowthSource | 'all')}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sources</SelectItem>
            {SOURCES.map((s) => <SelectItem key={s} value={s}>{SOURCE_LABEL[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={String(minScore)} onValueChange={(v) => setMinScore(Number(v))}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">Any score</SelectItem>
            <SelectItem value="40">Score 40+</SelectItem>
            <SelectItem value="70">Score 70+</SelectItem>
          </SelectContent>
        </Select>
        {view === 'table' && (
          <>
            <Select value={stage} onValueChange={(v) => setStage(v as GrowthStage | 'open' | 'all')}>
              <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open leads</SelectItem>
                <SelectItem value="all">All stages</SelectItem>
                {ALL_STAGES.map((s) => <SelectItem key={s} value={s}>{STAGE_META[s].label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
              <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="updated">Recently updated</SelectItem>
                <SelectItem value="score">Highest score</SelectItem>
                <SelectItem value="followup">Next follow-up</SelectItem>
                <SelectItem value="created">Newest</SelectItem>
              </SelectContent>
            </Select>
          </>
        )}
      </div>

      {isError ? (
        <Card className="p-6 text-sm text-destructive">Could not load leads: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <div className="grid gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div>
      ) : leads.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title="No leads yet" description="Add your first prospect, or import the firms you have already contacted from a spreadsheet." />
          <div className="flex justify-center gap-2 pb-8">
            <Button variant="outline" onClick={() => setImporting(true)}><Upload className="h-4 w-4" /> Import</Button>
            <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New lead</Button>
          </div>
        </Card>
      ) : view === 'board' ? (
        <>
          <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-3">
            {PIPELINE_STAGES.map((s) => {
              const col = filtered.filter((l) => l.stage === s)
              return (
                <section
                  key={s}
                  aria-label={STAGE_META[s].label}
                  {...dropProps(s)}
                  className={cn('flex w-64 shrink-0 flex-col rounded-xl border bg-muted/30 transition-colors', dragOver === s && 'border-primary bg-primary/5')}
                >
                  <header className="flex items-center justify-between px-3 py-2.5">
                    <h2 className="text-sm font-semibold">{STAGE_META[s].label}</h2>
                    <span className="text-xs tabular-nums text-muted-foreground">{col.length}</span>
                  </header>
                  <div className="flex max-h-[62vh] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2">
                    {col.map((l) => (
                      <LeadCard key={l.id} lead={l} owner={l.owner_id ? peopleById.get(l.owner_id) : undefined} sub={l.organization_id ? subByOrg.get(l.organization_id) : undefined} onMove={move} />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {(['lost', 'disqualified'] as const).map((s) => (
              <div
                key={s}
                {...dropProps(s)}
                className={cn('flex items-center justify-between rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground transition-colors', dragOver === s && 'border-destructive bg-destructive/5')}
              >
                <span>Drop here to mark <b>{STAGE_META[s].label.toLowerCase()}</b></span>
                <button type="button" className="text-xs underline-offset-2 hover:underline" onClick={() => { setView('table'); setStage(s) }}>
                  {closedCounts[s]} {STAGE_META[s].label.toLowerCase()}
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
        {/* Phones: one card per lead, like the firm app's lists. */}
        <Card className="md:hidden">
          <ul className="divide-y">
            {filtered.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">No leads match these filters.</li>}
            {filtered.map((l) => (
              <li key={l.id}>
                <Link to={`/platform/growth/leads/${l.id}`} className="block px-4 py-3.5 active:bg-muted/50">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-medium leading-snug">{l.firm?.name}</p>
                    <ScorePill score={l.score} />
                  </div>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">
                    {[l.contact?.full_name, l.firm?.city].filter(Boolean).join(' · ') || 'No named contact'}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <StageBadge stage={l.stage} />
                    <SignupBadge sub={l.organization_id ? subByOrg.get(l.organization_id) : undefined} />
                    {l.next_followup_at && (
                      <span className={cn('inline-flex items-center gap-1 text-xs', isPast(new Date(l.next_followup_at)) ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                        <CalendarClock className="h-3 w-3" /> {format(new Date(l.next_followup_at), 'd MMM')}
                      </span>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="hidden overflow-hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Firm</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="text-right">Score</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Next follow-up</TableHead>
                <TableHead>Last touch</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow><TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">No leads match these filters.</TableCell></TableRow>
              )}
              {filtered.map((l) => (
                <TableRow key={l.id} className="cursor-pointer" onClick={() => navigate(`/platform/growth/leads/${l.id}`)}>
                  <TableCell>
                    <p className="font-medium">{l.firm?.name}</p>
                    <p className="text-xs text-muted-foreground">{[l.firm?.city, l.firm?.country && countryName(l.firm.country)].filter(Boolean).join(', ')}</p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {l.contact?.full_name ?? '—'}
                    {l.contact?.job_title && <span className="block text-xs text-muted-foreground">{l.contact.job_title}</span>}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <StageBadge stage={l.stage} />
                      <SignupBadge sub={l.organization_id ? subByOrg.get(l.organization_id) : undefined} />
                    </div>
                  </TableCell>
                  <TableCell className="text-right"><ScorePill score={l.score} breakdown={l.score_breakdown} /></TableCell>
                  <TableCell className="text-sm">{l.owner_id ? personName(peopleById.get(l.owner_id)) : <span className="text-muted-foreground">Unassigned</span>}</TableCell>
                  <TableCell className="text-sm">{SOURCE_LABEL[l.source]}</TableCell>
                  <TableCell className={cn('text-sm', l.next_followup_at && isPast(new Date(l.next_followup_at)) && 'font-medium text-destructive')}>
                    {l.next_followup_at ? format(new Date(l.next_followup_at), 'd MMM, HH:mm') : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {l.last_interaction_at ? formatDistanceToNow(new Date(l.last_interaction_at), { addSuffix: true }) : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        </>
      )}

      <LeadFormDialog open={creating} onOpenChange={(o) => { setCreating(o); if (!o && params.get('new')) setParams((p) => { p.delete('new'); return p }, { replace: true }) }} />
      <ImportDialog open={importing} onOpenChange={setImporting} />
      <LostReasonDialog open={Boolean(losing)} onOpenChange={(o) => !o && setLosing(null)} onConfirm={confirmLost} loading={update.isPending} />
    </div>
  )
}
