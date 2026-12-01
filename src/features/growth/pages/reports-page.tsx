import * as React from 'react'
import { Link } from 'react-router-dom'
import { format, subDays, subMonths } from 'date-fns'
import { Copy, Lightbulb, RefreshCw } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { DistributionBars } from '@/shared/components/bar-chart'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { toast } from '@/shared/components/ui/sonner'
import { KpiCard } from '@/features/platform/components/kpi-card'
import { errorMessage } from '@/shared/lib/errors'
import { Mail, MessageSquareReply, PhoneCall, CheckCircle2 } from 'lucide-react'
import type { GrowthReport } from '@/shared/types/growth.types'
import { useGrowthOverview, useReport, useSyncSignups } from '../hooks/use-growth'
import { CALL_OUTCOMES } from '../components/log-call-dialog'
import { SOURCE_LABEL } from '../lib/constants'
import { CAMPAIGN_STATUS } from './campaigns-page'

type Period = '7d' | '30d' | '90d' | 'all'
const PERIOD_LABEL: Record<Period, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', all: 'All time' }
const range = (p: Period) => {
  const to = new Date()
  to.setMinutes(to.getMinutes() + 1, 0, 0)
  return { from: p === '7d' ? subDays(to, 7) : p === '30d' ? subDays(to, 30) : p === '90d' ? subMonths(to, 3) : new Date('2025-01-01T00:00:00Z'), to }
}
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')

/** Plain, rule-based suggestions from the numbers (no AI). */
function suggestions(r: GrowthReport, overdue: number): { text: string; to?: string }[] {
  const out: { text: string; to?: string }[] = []
  if (overdue > 0) out.push({ text: `${overdue} follow-up${overdue === 1 ? ' is' : 's are'} overdue — clear these first.`, to: '/platform/growth/followups' })
  if (r.trials_ending.length) out.push({ text: `${r.trials_ending.length} trial${r.trials_ending.length === 1 ? '' : 's'} end within 7 days (${r.trials_ending.map((t) => t.firm).join(', ')}) — call them about a plan.`, to: '/platform/growth/calls' })
  if (r.uncalled_unreplied > 0) out.push({ text: `${r.uncalled_unreplied} firms were emailed over a week ago, never replied and have never been called — they are at the top of your call list.`, to: '/platform/growth/calls' })
  if (r.stale > 0) out.push({ text: `${r.stale} open leads have had no contact for 2+ weeks and nothing scheduled — add them to a sequence or close them.`, to: '/platform/growth/sequences' })
  const ch = r.channels.filter((c) => c.leads >= 3)
  const best = [...ch].sort((a, b) => b.replied / b.leads - a.replied / a.leads)[0]
  const worst = [...ch].sort((a, b) => a.replied / a.leads - b.replied / b.leads)[0]
  if (best && best.replied > 0) out.push({ text: `${SOURCE_LABEL[best.source] ?? best.source} gets the best response so far (${pct(best.replied, best.leads)} replied). Put more effort there.` })
  if (worst && best && worst.source !== best.source && worst.leads >= 10 && worst.replied / worst.leads < 0.05)
    out.push({ text: `${SOURCE_LABEL[worst.source] ?? worst.source}: ${worst.leads} leads, ${pct(worst.replied, worst.leads)} replied. Try calling these firms instead of more emails.` })
  const calls = r.calls.total
  const spoke = (r.calls.by_outcome.spoke ?? 0) + (r.calls.by_outcome.wants_demo ?? 0) + (r.calls.by_outcome.callback ?? 0)
  if (calls >= 5 && spoke / calls < 0.25) out.push({ text: `Only ${pct(spoke, calls)} of calls reached someone. Try mid-morning (10–12) and the firm's main line.` })
  if (r.signups.expired > 0) out.push({ text: `${r.signups.expired} signed-up firm${r.signups.expired === 1 ? '' : 's'} let their trial or subscription lapse — a win-back call is worth it.`, to: '/platform/growth/pipeline?view=table' })
  if (!out.length) out.push({ text: 'Nothing urgent. Keep the call list and follow-ups clear each day.' })
  return out
}

export function ReportsPage() {
  const [period, setPeriod] = React.useState<Period>('30d')
  const rng = React.useMemo(() => range(period), [period])
  const { data: r, isLoading, error } = useReport(rng.from, rng.to)
  const { data: o } = useGrowthOverview({ ...rng, owner: null, source: null })
  const sync = useSyncSignups()

  const summary = r && o
    ? [
        `The Counsel — sales summary, ${PERIOD_LABEL[period].toLowerCase()} (to ${format(new Date(), 'd MMM yyyy')})`,
        `Pipeline: ${o.open_leads} open leads (${o.total_prospects} total), ${o.new_leads} new in the period.`,
        `Outreach: ${r.emails_sent} emails sent automatically, ${r.calls.total} calls logged, ${r.replies} firms replied.`,
        `Sign-ups: ${r.signups.trialing} on trial, ${r.signups.paying} paying, ${r.signups.expired} lapsed (of ${r.signups.linked} linked to leads).`,
        `Follow-ups: ${r.followups.done} done (${pct(r.followups.done_on_time, r.followups.done)} on time), ${r.followups.overdue_now} overdue now.`,
        `Won ${o.closed_won}, lost ${o.closed_lost} in the period.`,
      ].join('\n')
    : ''

  return (
    <div className="space-y-6">
      <PageHeader
        title="Growth Reports"
        description="What is working: by channel, campaign, sequence and call. Real numbers only."
        actions={
          <div className="flex gap-2">
            <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
              <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-40"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(PERIOD_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        }
      />
      {error && <Card className="p-6 text-sm text-destructive">Could not load the report: {errorMessage(error)}</Card>}
      {isLoading || !r ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <KpiCard label="Emails sent" value={r.emails_sent} hint={`${r.emails_logged} emails logged in total`} icon={Mail} />
            <KpiCard label="Calls made" value={r.calls.total} hint={PERIOD_LABEL[period]} icon={PhoneCall} />
            <KpiCard label="Firms that replied" value={r.replies} hint={PERIOD_LABEL[period]} icon={MessageSquareReply} />
            <KpiCard label="Follow-ups on time" value={pct(r.followups.done_on_time, r.followups.done)} hint={`${r.followups.done} done · ${r.followups.overdue_now} overdue now`} icon={CheckCircle2} />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Lightbulb className="h-4 w-4 text-primary" /> What to do next</CardTitle></CardHeader>
              <CardContent>
                <ul className="space-y-2.5 text-sm">
                  {suggestions(r, r.followups.overdue_now).map((s, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                      <span>{s.text} {s.to && <Link to={s.to} className="text-primary hover:underline">Open</Link>}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">Suggestions are worked out from your numbers by simple rules.</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex-row items-center justify-between pb-2">
                <CardTitle className="text-base">Executive summary</CardTitle>
                <Button size="sm" variant="outline" disabled={!summary} onClick={() => navigator.clipboard.writeText(summary).then(() => toast.success('Copied'))}><Copy className="h-4 w-4" /> Copy</Button>
              </CardHeader>
              <CardContent><p className="whitespace-pre-wrap text-sm leading-relaxed">{summary || '…'}</p></CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Channels — from first touch to paying customer</CardTitle>
              <p className="text-xs text-muted-foreground">All leads by where they came from (not limited to the period), and how far they have got.</p>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Channel</TableHead>
                    <TableHead className="text-right">Leads</TableHead>
                    <TableHead className="text-right">Contacted</TableHead>
                    <TableHead className="text-right">Replied</TableHead>
                    <TableHead className="text-right">Demo</TableHead>
                    <TableHead className="text-right">Trial</TableHead>
                    <TableHead className="text-right">Paying</TableHead>
                    <TableHead className="pr-6 text-right">Reply rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.channels.map((c) => (
                    <TableRow key={c.source}>
                      <TableCell className="pl-6 font-medium">{SOURCE_LABEL[c.source] ?? c.source}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.leads}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.touched}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.replied}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.demo}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.trial}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.customer}</TableCell>
                      <TableCell className="pr-6 text-right tabular-nums">{pct(c.replied, c.leads)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Calls — what happened</CardTitle></CardHeader>
              <CardContent>
                {r.calls.total === 0 ? (
                  <p className="text-sm text-muted-foreground">No calls logged in this period.</p>
                ) : (
                  <DistributionBars data={CALL_OUTCOMES.map((o) => ({ label: o.label, value: r.calls.by_outcome[o.value] ?? 0 }))} />
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex-row items-center justify-between pb-2">
                <CardTitle className="text-base">Sign-ups on The Counsel</CardTitle>
                <Button size="sm" variant="ghost" loading={sync.isPending} onClick={async () => {
                  try { const n = await sync.mutateAsync(); toast.success(n ? `${n} lead${n === 1 ? '' : 's'} moved to Trial / Customer` : 'Everything is already up to date') } catch (err) { toast.error('Could not update', { description: errorMessage(err) }) }
                }}><RefreshCw className="h-4 w-4" /> Update stages</Button>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <dl className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">On trial</dt><dd className="font-display text-2xl font-semibold">{r.signups.trialing}</dd></div>
                  <div className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">Paying</dt><dd className="font-display text-2xl font-semibold">{r.signups.paying}</dd></div>
                  <div className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">Lapsed</dt><dd className="font-display text-2xl font-semibold">{r.signups.expired}</dd></div>
                </dl>
                <p className="text-xs text-muted-foreground">
                  Trial → paying: {pct(r.signups.paying, r.signups.linked)} of signed-up leads. Leads move to Trial / Customer automatically every morning from their real subscription.
                </p>
                {r.trials_ending.length > 0 && (
                  <ul className="space-y-1">
                    {r.trials_ending.map((t) => (
                      <li key={t.lead_id}><Link className="hover:text-primary" to={`/platform/growth/leads/${t.lead_id}`}>{t.firm}</Link> <span className="text-muted-foreground">· trial ends {format(new Date(t.ends), 'd MMM')}</span></li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Campaigns</CardTitle></CardHeader>
              <CardContent className="px-0">
                {r.campaigns.length === 0 ? (
                  <p className="px-6 text-sm text-muted-foreground">No campaigns launched yet.</p>
                ) : (
                  <Table>
                    <TableHeader><TableRow><TableHead className="pl-6">Campaign</TableHead><TableHead className="text-right">Sent</TableHead><TableHead className="text-right">Replied</TableHead><TableHead className="pr-6 text-right">Bounced</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {r.campaigns.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell className="pl-6"><Link className="font-medium hover:text-primary" to={`/platform/growth/campaigns/${c.id}`}>{c.name}</Link> <Badge variant={CAMPAIGN_STATUS[c.status].variant} className="ml-1">{CAMPAIGN_STATUS[c.status].label}</Badge></TableCell>
                          <TableCell className="text-right tabular-nums">{c.sent}</TableCell>
                          <TableCell className="text-right tabular-nums">{c.replied} <span className="text-xs text-muted-foreground">({pct(c.replied, c.sent)})</span></TableCell>
                          <TableCell className="pr-6 text-right tabular-nums">{c.bounced}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Sequences</CardTitle></CardHeader>
              <CardContent className="px-0">
                {r.sequences.length === 0 ? (
                  <p className="px-6 text-sm text-muted-foreground">No sequences yet.</p>
                ) : (
                  <Table>
                    <TableHeader><TableRow><TableHead className="pl-6">Sequence</TableHead><TableHead className="text-right">Leads</TableHead><TableHead className="text-right">Running</TableHead><TableHead className="pr-6 text-right">Replied</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {r.sequences.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="pl-6"><Link className="font-medium hover:text-primary" to="/platform/growth/sequences">{s.name}</Link> {!s.active && <Badge variant="muted" className="ml-1">Off</Badge>}</TableCell>
                          <TableCell className="text-right tabular-nums">{s.enrolled}</TableCell>
                          <TableCell className="text-right tabular-nums">{s.running}</TableCell>
                          <TableCell className="pr-6 text-right tabular-nums">{s.replied} <span className="text-xs text-muted-foreground">({pct(s.replied, s.enrolled)})</span></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
