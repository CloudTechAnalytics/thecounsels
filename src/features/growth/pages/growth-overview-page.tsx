import * as React from 'react'
import { Link } from 'react-router-dom'
import { format, formatDistanceToNow, subDays, subMonths } from 'date-fns'
import { AlertTriangle, ArrowRight, Link2, Plus, Target, TrendingUp, Trophy, Wallet, Users } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { PageHeader } from '@/shared/components/page-header'
import { BarChart, DistributionBars } from '@/shared/components/bar-chart'
import { EmptyState } from '@/shared/components/empty-state'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { toast } from '@/shared/components/ui/sonner'
import { KpiCard } from '@/features/platform/components/kpi-card'
import { errorMessage } from '@/shared/lib/errors'
import { formatMoneyCompact } from '@/shared/lib/format'
import type { GrowthSource, UnlinkedSignup } from '@/shared/types/growth.types'
import { useGrowthOverview, useLeads, usePlatformPeople, useUnlinkedSignups, useUpdateLead } from '../hooks/use-growth'
import { ACTIVITY_LABEL, LOST_REASON_LABEL, PIPELINE_STAGES, SOURCES, SOURCE_LABEL, STAGE_META, isOpenStage } from '../lib/constants'
import { LeadFormDialog, type LeadPrefill } from '../components/lead-form-dialog'
import { personName } from '../components/growth-ui'

type Period = '30d' | '90d' | '12m' | 'all'
const PERIOD_LABEL: Record<Period, string> = { '30d': 'Last 30 days', '90d': 'Last 90 days', '12m': 'Last 12 months', all: 'All time' }

function rangeFor(p: Period): { from: Date; to: Date } {
  const to = new Date()
  to.setMinutes(to.getMinutes() + 1, 0, 0)
  const from = p === '30d' ? subDays(to, 30) : p === '90d' ? subDays(to, 90) : p === '12m' ? subMonths(to, 12) : new Date('2025-01-01T00:00:00Z')
  return { from, to }
}

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')

function UnlinkedSignups() {
  const { data = [], isLoading } = useUnlinkedSignups()
  const { data: leads = [] } = useLeads()
  const update = useUpdateLead()
  const [prefill, setPrefill] = React.useState<LeadPrefill | null>(null)

  const linkTo = async (s: UnlinkedSignup, leadId: string) => {
    try {
      await update.mutateAsync({ id: leadId, patch: { organization_id: s.organization_id } })
      toast.success(`Linked ${s.name} to its lead`)
    } catch (err) {
      toast.error('Could not link', { description: errorMessage(err) })
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Sign-ups not in the pipeline</CardTitle>
        <p className="text-xs text-muted-foreground">Firms that registered on The Counsel but are not linked to a lead yet.</p>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-24" />
        ) : data.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">Every sign-up is linked to a lead.</p>
        ) : (
          <ul className="divide-y">
            {data.slice(0, 8).map((s) => {
              const openLead = s.suggested_firm_id ? leads.find((l) => l.firm_id === s.suggested_firm_id && isOpenStage(l.stage)) : undefined
              return (
                <li key={s.organization_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link to={`/platform/organizations/${s.organization_id}`} className="text-sm font-medium hover:text-primary">{s.name}</Link>
                    <p className="text-xs text-muted-foreground">
                      Joined {format(new Date(s.created_at), 'd MMM yyyy')} · {s.subscription_status ?? 'no subscription'}
                      {s.plan_name ? ` · ${s.plan_name}` : ''} · {s.member_count} {s.member_count === 1 ? 'user' : 'users'}
                    </p>
                  </div>
                  {openLead ? (
                    <Button size="sm" variant="outline" loading={update.isPending} onClick={() => linkTo(s, openLead.id)}>
                      <Link2 className="h-4 w-4" /> Link to {openLead.firm?.name}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setPrefill({ firmId: s.suggested_firm_id ?? undefined, firmName: s.name, website: s.website, organizationId: s.organization_id, source: 'signup' })
                      }
                    >
                      <Plus className="h-4 w-4" /> Create lead
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {data.length > 8 && <p className="pt-2 text-xs text-muted-foreground">+{data.length - 8} more</p>}
      </CardContent>
      <LeadFormDialog open={Boolean(prefill)} onOpenChange={(o) => !o && setPrefill(null)} prefill={prefill ?? undefined} />
    </Card>
  )
}

export function GrowthOverviewPage() {
  const { userId } = useAuth()
  const [period, setPeriod] = React.useState<Period>('90d')
  const [owner, setOwner] = React.useState<string>('all')
  const [source, setSource] = React.useState<GrowthSource | 'all'>('all')
  const { data: people = [] } = usePlatformPeople()
  const range = React.useMemo(() => rangeFor(period), [period])
  const { data: o, isLoading, error } = useGrowthOverview({
    ...range,
    owner: owner === 'all' ? null : owner === 'me' ? userId : owner,
    source: source === 'all' ? null : source,
  })

  const closed = (o?.closed_won ?? 0) + (o?.closed_lost ?? 0)
  const funnel = PIPELINE_STAGES.map((s) => ({ label: STAGE_META[s].label, value: o?.reached[s] ?? 0 }))
  const trend = (o?.trend ?? []).map((t) => ({ label: format(new Date(t.bucket), o?.trend_bucket === 'week' ? 'd MMM' : 'MMM yy'), value: t.new }))
  const lost = Object.entries(o?.lost_reasons ?? {}).map(([k, v]) => ({ label: LOST_REASON_LABEL[k as keyof typeof LOST_REASON_LABEL] ?? k, value: v ?? 0 }))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Growth Overview"
        description="How The Counsel is finding, winning and converting law firms. Every number comes from recorded leads and real subscriptions."
        actions={
          <Button asChild>
            <Link to="/platform/growth/pipeline?new=1"><Plus className="h-4 w-4" /> New lead</Link>
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2">
        <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(PERIOD_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={owner} onValueChange={setOwner}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All owners</SelectItem>
            <SelectItem value="me">Mine</SelectItem>
            {people.map((p) => <SelectItem key={p.id} value={p.id}>{personName(p)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={source} onValueChange={(v) => setSource(v as GrowthSource | 'all')}>
          <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All channels</SelectItem>
            {SOURCES.map((s) => <SelectItem key={s} value={s}>{SOURCE_LABEL[s]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {error && <Card className="p-6 text-sm text-destructive">Could not load the overview: {errorMessage(error)}</Card>}

      {!error && !isLoading && o && o.total_prospects === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="No prospects recorded yet"
            description="Add the firms you are talking to — or import the ones you have already contacted — and this page fills in from real data."
            action={{ label: 'Open the pipeline', to: '/platform/growth/pipeline' }}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <KpiCard label="Open leads" value={o?.open_leads ?? 0} hint={o?.avg_score_open != null ? `Average score ${o.avg_score_open} · ${o.total_prospects} prospects in total` : undefined} icon={Target} loading={isLoading} />
            <KpiCard label="New leads" value={o?.new_leads ?? 0} hint={PERIOD_LABEL[period]} icon={TrendingUp} loading={isLoading} />
            <KpiCard label="Win rate" value={pct(o?.closed_won ?? 0, closed)} hint={closed ? `${o?.closed_won} won · ${o?.closed_lost} lost or disqualified, closed in period` : 'No leads closed in this period'} icon={Trophy} loading={isLoading} />
            <KpiCard
              label="Pipeline value (est.)"
              value={`${formatMoneyCompact(o?.pipeline_value ?? 0)}/mo`}
              hint={o?.pipeline_unvalued ? `Estimate from likely plans · ${o.pipeline_unvalued} open leads have no value yet` : 'Estimate from likely plans and your own estimates'}
              icon={Wallet}
              loading={isLoading}
            />
          </div>

          {o && (o.followups_overdue > 0 || o.followups_due_today > 0) && (
            <Link to="/platform/growth/followups" className="flex items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/5 px-4 py-3 text-sm transition-colors hover:bg-warning/10">
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-warning" />
                {o.followups_overdue > 0 && <b>{o.followups_overdue} overdue</b>}
                {o.followups_overdue > 0 && o.followups_due_today > 0 && ' · '}
                {o.followups_due_today > 0 && <span>{o.followups_due_today} due today</span>}
                <span className="text-muted-foreground">· {o.followups_next_7_days} more in the next 7 days</span>
              </span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Funnel — leads that reached each stage</CardTitle>
                <p className="text-xs text-muted-foreground">{PERIOD_LABEL[period]}. A lead counts once per stage it entered, even if it has moved on.</p>
              </CardHeader>
              <CardContent>{isLoading ? <Skeleton className="h-64" /> : <DistributionBars data={funnel} />}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">New leads per {o?.trend_bucket ?? 'week'}</CardTitle>
                <p className="text-xs text-muted-foreground">{PERIOD_LABEL[period]}</p>
              </CardHeader>
              <CardContent>{isLoading ? <Skeleton className="h-56" /> : trend.length ? <div className="overflow-x-auto"><BarChart data={trend} className="min-w-[320px]" /></div> : <p className="text-sm text-muted-foreground">No data.</p>}</CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Channels</CardTitle>
                <p className="text-xs text-muted-foreground">Leads created in the period, by where they came from, and where they are now.</p>
              </CardHeader>
              <CardContent className="px-0">
                {(o?.by_source.length ?? 0) === 0 ? (
                  <p className="px-6 py-4 text-sm text-muted-foreground">No leads created in this period.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">Channel</TableHead>
                        <TableHead className="text-right">Leads</TableHead>
                        <TableHead className="text-right">Qualified+</TableHead>
                        <TableHead className="text-right">Customers</TableHead>
                        <TableHead className="pr-6 text-right">Conversion</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {o?.by_source.map((s) => (
                        <TableRow key={s.source}>
                          <TableCell className="pl-6 font-medium">{SOURCE_LABEL[s.source] ?? s.source}</TableCell>
                          <TableCell className="text-right tabular-nums">{s.leads}</TableCell>
                          <TableCell className="text-right tabular-nums">{s.qualified}</TableCell>
                          <TableCell className="text-right tabular-nums">{s.customers}</TableCell>
                          <TableCell className="pr-6 text-right tabular-nums">{pct(s.customers, s.leads)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Signed-up prospects</CardTitle>
                <p className="text-xs text-muted-foreground">Live status of firms in the pipeline that have an account on The Counsel.</p>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">On trial</dt><dd className="font-display text-2xl font-semibold tabular-nums">{o?.active_trials ?? 0}</dd></div>
                  <div className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">Paying</dt><dd className="font-display text-2xl font-semibold tabular-nums">{o?.paying_customers ?? 0}</dd></div>
                  <div className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">Linked</dt><dd className="font-display text-2xl font-semibold tabular-nums">{o?.linked_signups ?? 0}</dd></div>
                </dl>
                {lost.length > 0 && (
                  <div className="mt-5">
                    <p className="mb-2 text-sm font-medium">Why leads were lost</p>
                    <DistributionBars data={lost} />
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <UnlinkedSignups />
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Recent activity</CardTitle></CardHeader>
              <CardContent>
                {(o?.recent_activity.length ?? 0) === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">Nothing yet.</p>
                ) : (
                  <ul className="divide-y">
                    {o?.recent_activity.slice(0, 8).map((a) => (
                      <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0 text-sm">
                          <p>
                            <span className="font-medium">{ACTIVITY_LABEL[a.type]}</span>
                            {a.type === 'stage_change' && a.meta?.to ? ` → ${STAGE_META[a.meta.to as keyof typeof STAGE_META]?.label ?? String(a.meta.to)}` : ''}
                            {a.firm_name && (
                              <>
                                {' · '}
                                {a.lead_id ? <Link className="hover:text-primary" to={`/platform/growth/leads/${a.lead_id}`}>{a.firm_name}</Link> : a.firm_name}
                              </>
                            )}
                          </p>
                          {a.body && <p className="truncate text-xs text-muted-foreground">{a.body}</p>}
                        </div>
                        <span className="shrink-0 text-right text-xs text-muted-foreground">
                          {formatDistanceToNow(new Date(a.occurred_at), { addSuffix: true })}
                          {a.actor_name && <span className="block">{a.actor_name}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
