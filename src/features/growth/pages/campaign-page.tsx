import * as React from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { addMinutes, format } from 'date-fns'
import { AlertTriangle, ArrowLeft, CheckCircle2, Rocket, ShieldCheck, Square, Trash2, Undo2 } from 'lucide-react'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import type { CampaignFilters, CampaignRow, GrowthSource, GrowthStage } from '@/shared/types/growth.types'
import {
  useCampaign,
  useCampaignAction,
  useCampaignAudience,
  useCampaignMembers,
  useDeleteCampaign,
  useGrowthCanAdmin,
  useKnowledge,
  useLeads,
  useOutreach,
  usePlatformPeople,
  useRepliedLeads,
  useSaveCampaign,
} from '../hooks/use-growth'
import { ALL_STAGES, SOURCES, SOURCE_LABEL, STAGE_META, countryName } from '../lib/constants'
import { ChipsInput, Field, NONE, personName } from '../components/growth-ui'
import { CAMPAIGN_STATUS } from './campaigns-page'

function Toggles<T extends string>({ all, value, onChange, label }: { all: T[]; value: T[]; onChange: (v: T[]) => void; label: (v: T) => string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {all.map((v) => {
        const on = value.includes(v)
        return (
          <button
            key={v}
            type="button"
            onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])}
            className={cn('rounded-full border px-2.5 py-1 text-xs transition-colors', on ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:border-primary/50')}
          >
            {label(v)}
          </button>
        )
      })}
    </div>
  )
}

const firstNameOf = (n: string | null) => (n ? n.replace(/^(mr|mrs|ms|dr|barr|chief|prof)\.?\s+/i, '').split(/\s+/)[0] : 'there')
const render = (t: string, firm: string, contact: string | null) => t.replace(/\{firm\}/g, firm).replace(/\{first_name\}/g, firstNameOf(contact))

function useDebounced<T>(value: T, ms = 500): T {
  const [v, setV] = React.useState(value)
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

function Results({ campaign }: { campaign: CampaignRow }) {
  const { data: members = [], isLoading } = useCampaignMembers(campaign.id)
  const replied = useRepliedLeads(campaign.id, members.map((m) => m.lead_id), campaign.launched_at)
  const count = (s: string) => members.filter((m) => m.status === s).length
  const opened = members.filter((m) => m.opened_at).length
  const tiles: [string, number, string?][] = [
    ['Recipients', members.length],
    ['Waiting to send', count('scheduled')],
    ['Sent', count('sent') + count('delivered') + count('bounced') + count('complained')],
    ['Delivered', count('delivered'), 'Needs the Resend webhook'],
    ['Replied', replied.data?.size ?? 0, 'Leads with a reply logged after launch'],
    ['Bounced / spam', count('bounced') + count('complained'), 'Added to do-not-contact automatically'],
  ]
  if (isLoading) return <Skeleton className="h-40" />
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Results</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tiles.map(([label, n, hint]) => (
            <div key={label} className="rounded-lg border p-3" title={hint}>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="font-display text-2xl font-semibold tabular-nums">{n}</p>
            </div>
          ))}
        </div>
        {opened > 0 && <p className="text-xs text-muted-foreground">{opened} recorded opens (opens are approximate; many email apps block tracking).</p>}
        <div className="max-h-96 overflow-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Firm</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-sm">{m.lead ? <Link className="hover:text-primary" to={`/platform/growth/leads/${m.lead.id}`}>{m.lead.firm?.name}</Link> : '—'}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{m.email}</TableCell>
                  <TableCell>
                    <Badge variant={m.status === 'bounced' || m.status === 'complained' ? 'destructive' : m.status === 'delivered' || m.status === 'sent' ? 'success' : 'muted'}>
                      {m.status}
                    </Badge>
                    {replied.data?.has(m.lead_id) && <Badge className="ml-1" variant="default">replied</Badge>}
                    {m.error && <span className="ml-1 text-xs text-muted-foreground">{m.error}</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}

export function CampaignPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data: campaign, isLoading, error } = useCampaign(id)
  const { data: canAdmin } = useGrowthCanAdmin()
  const { data: docs = [] } = useKnowledge()
  const { data: leads = [] } = useLeads()
  const { data: people = [] } = usePlatformPeople()
  const { data: outreach } = useOutreach()
  const save = useSaveCampaign()
  const act = useCampaignAction()
  const del = useDeleteCampaign()
  const [f, setF] = React.useState<CampaignRow | null>(null)
  const [previewLead, setPreviewLead] = React.useState<string>('')
  const [confirmLaunch, setConfirmLaunch] = React.useState(false)
  const [confirmStop, setConfirmStop] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  React.useEffect(() => {
    if (campaign) setF(campaign)
  }, [campaign])

  const filters = useDebounced(f?.filters ?? {})
  const basis = f?.lawful_basis ?? 'legitimate_interest'
  const audience = useCampaignAudience(filters, basis, Boolean(f))
  const eligible = (audience.data ?? []).filter((a) => !a.excluded_reason)
  const excluded = (audience.data ?? []).filter((a) => a.excluded_reason)
  const reasons = Object.entries(excluded.reduce<Record<string, number>>((m, a) => ({ ...m, [a.excluded_reason!]: (m[a.excluded_reason!] ?? 0) + 1 }), {}))
  const southAfrica = eligible.some((a) => leads.find((l) => l.id === a.lead_id)?.firm?.country === 'ZA')
  const templates = docs.filter((d) => d.category === 'template' && d.status === 'published')
  const countries = [...new Set(leads.map((l) => l.firm?.country).filter(Boolean) as string[])].sort()

  if (isLoading || (!f && !error)) return <Skeleton className="h-96" />
  if (error || !campaign || !f) return <Card className="p-6 text-sm text-destructive">Could not load this campaign: {errorMessage(error)}</Card>

  const editable = campaign.status === 'draft'
  const dirty = JSON.stringify(f) !== JSON.stringify(campaign)
  const setFilters = (patch: Partial<CampaignFilters>) => setF({ ...f, filters: { ...f.filters, ...patch } })
  const preview = eligible.find((a) => a.lead_id === previewLead) ?? eligible[0]
  const unknownPlaceholder = /\{(?!firm\}|first_name\})[a-z_]+\}/.test(f.email_subject + f.email_body)
  const start = f.start_at ? new Date(f.start_at) : new Date()
  const dailyCap = outreach?.daily_cap ?? 50

  const doSave = async () => {
    try {
      await save.mutateAsync({ id: f.id, input: { name: f.name, email_subject: f.email_subject, email_body: f.email_body, template_id: f.template_id, filters: f.filters, lawful_basis: f.lawful_basis, start_at: f.start_at, spacing_minutes: f.spacing_minutes } })
      toast.success('Draft saved')
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }
  const run = async (action: 'approve_campaign' | 'unapprove_campaign' | 'launch_campaign' | 'cancel_campaign', msg: string) => {
    try {
      const res = await act.mutateAsync({ action, id: campaign.id })
      if (action === 'launch_campaign') {
        const r = res as { scheduled: number; skipped: number }
        toast.success(`Launched: ${r.scheduled} emails scheduled`, { description: r.skipped ? `${r.skipped} skipped (do-not-contact, no email or emailed recently).` : undefined })
      } else toast.success(msg)
    } catch (err) {
      toast.error('Could not do that', { description: errorMessage(err) })
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/platform/growth/campaigns" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Campaigns</Link>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            {editable ? (
              <Input className="h-auto max-w-xl border-transparent px-0 font-display text-2xl font-semibold shadow-none focus-visible:border-border sm:text-3xl" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            ) : (
              <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{campaign.name}</h1>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge variant={CAMPAIGN_STATUS[campaign.status].variant}>{CAMPAIGN_STATUS[campaign.status].label}</Badge>
              {campaign.approved_by && <span>Approved by {personName(people.find((p) => p.id === campaign.approved_by))} {campaign.approved_at && format(new Date(campaign.approved_at), 'd MMM, HH:mm')}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {editable && (
              <>
                <Button variant="ghost" size="icon" aria-label="Delete draft" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" /></Button>
                <Button variant="outline" disabled={!dirty} loading={save.isPending} onClick={doSave}>Save draft</Button>
                {canAdmin ? (
                  <Button disabled={dirty || eligible.length === 0 || unknownPlaceholder} loading={act.isPending} onClick={() => run('approve_campaign', 'Approved — ready to launch')} title={dirty ? 'Save first' : undefined}>
                    <ShieldCheck className="h-4 w-4" /> Approve
                  </Button>
                ) : (
                  <span className="self-center text-xs text-muted-foreground">An administrator must approve it</span>
                )}
              </>
            )}
            {campaign.status === 'approved' && (
              <>
                <Button variant="outline" loading={act.isPending} onClick={() => run('unapprove_campaign', 'Back to draft')}><Undo2 className="h-4 w-4" /> Back to draft</Button>
                <Button onClick={() => setConfirmLaunch(true)}><Rocket className="h-4 w-4" /> Launch</Button>
              </>
            )}
            {(campaign.status === 'running' || campaign.status === 'approved') && (
              <Button variant="outline" onClick={() => setConfirmStop(true)}><Square className="h-4 w-4" /> Stop</Button>
            )}
          </div>
        </div>
      </div>

      {campaign.status === 'running' || campaign.status === 'completed' || campaign.status === 'cancelled' ? (
        <Results campaign={campaign} />
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Email</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {editable && templates.length > 0 && (
                <Field label="Start from an approved template">
                  <Select
                    value={f.template_id ?? NONE}
                    onValueChange={(v) => {
                      const t = templates.find((x) => x.id === v)
                      if (!t) return setF({ ...f, template_id: null })
                      const m = t.body.match(/^subject:\s*(.+)\n+/i)
                      setF({ ...f, template_id: t.id, email_subject: m ? m[1].trim() : f.email_subject, email_body: m ? t.body.slice(m[0].length) : t.body })
                    }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Write my own</SelectItem>
                      {templates.map((t) => <SelectItem key={t.id} value={t.id}>{t.title}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field label="Subject"><Input disabled={!editable} value={f.email_subject} onChange={(e) => setF({ ...f, email_subject: e.target.value })} /></Field>
              <Field label="Message" hint="Plain text. Use {firm} and {first_name}. An unsubscribe line is added automatically at the bottom.">
                <Textarea disabled={!editable} rows={14} value={f.email_body} onChange={(e) => setF({ ...f, email_body: e.target.value })} />
              </Field>
              {unknownPlaceholder && <p className="text-xs text-destructive">Only {'{firm}'} and {'{first_name}'} can be filled in for a campaign.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Audience</CardTitle></CardHeader>
            <CardContent className={cn('space-y-4', !editable && 'pointer-events-none opacity-70')}>
              <Field label="Stages (none = all open stages)">
                <Toggles all={ALL_STAGES as GrowthStage[]} value={f.filters.stages ?? []} onChange={(v) => setFilters({ stages: v })} label={(s) => STAGE_META[s].label} />
              </Field>
              <Field label="Sources">
                <Toggles all={SOURCES} value={f.filters.sources ?? []} onChange={(v) => setFilters({ sources: v as GrowthSource[] })} label={(s) => SOURCE_LABEL[s]} />
              </Field>
              {countries.length > 0 && (
                <Field label="Countries">
                  <Toggles all={countries} value={f.filters.countries ?? []} onChange={(v) => setFilters({ countries: v })} label={(c) => countryName(c)} />
                </Field>
              )}
              <Field label="Tags (any of)"><ChipsInput value={f.filters.tags ?? []} onChange={(v) => setFilters({ tags: v })} /></Field>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Minimum score"><Input type="number" min={0} max={100} value={f.filters.min_score ?? 0} onChange={(e) => setFilters({ min_score: Number(e.target.value) || 0 })} /></Field>
                <Field label="Skip if emailed in the last (days)"><Input type="number" min={0} max={365} value={f.filters.recent_days ?? 14} onChange={(e) => setFilters({ recent_days: Math.max(0, Number(e.target.value) || 0) })} /></Field>
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={Boolean(f.filters.include_closed)} onChange={(e) => setFilters({ include_closed: e.target.checked })} />
                  Include customers / lost
                </label>
              </div>
              <Field label="Why we may email them">
                <div className="space-y-2 text-sm">
                  {(['legitimate_interest', 'consent'] as const).map((b) => (
                    <label key={b} className="flex items-start gap-2">
                      <input type="radio" name="basis" className="mt-1 accent-[hsl(var(--primary))]" checked={f.lawful_basis === b} onChange={() => setF({ ...f, lawful_basis: b })} />
                      <span>
                        <b>{b === 'consent' ? 'They agreed to hear from us' : 'Legitimate business interest'}</b>
                        <span className="block text-xs text-muted-foreground">
                          {b === 'consent'
                            ? 'Only contacts with a recorded email consent (for example from the website chat).'
                            : "Professional contacts and firms' published business addresses, about a relevant product, with an easy way to opt out."}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Sending</CardTitle></CardHeader>
            <CardContent className={cn('grid gap-3 sm:grid-cols-2', !editable && 'pointer-events-none opacity-70')}>
              <Field label="Start" hint="Blank = as soon as it is launched.">
                <Input type="datetime-local" value={f.start_at ? format(new Date(f.start_at), "yyyy-MM-dd'T'HH:mm") : ''} onChange={(e) => setF({ ...f, start_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
              </Field>
              <Field label="Minutes between emails" hint="Spacing looks more personal and protects delivery.">
                <Input type="number" min={1} max={240} value={f.spacing_minutes} onChange={(e) => setF({ ...f, spacing_minutes: Math.max(1, Math.min(240, Number(e.target.value) || 3)) })} />
              </Field>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {eligible.length} email{eligible.length === 1 ? '' : 's'} from {format(start, 'EEE d MMM, HH:mm')} to about {format(addMinutes(start, Math.max(0, eligible.length - 1) * f.spacing_minutes), 'EEE d MMM, HH:mm')}.
                The daily cap ({dailyCap}) and the master switch in Growth Settings still apply{outreach && !outreach.auto_send_enabled ? ' — automatic sending is currently OFF, so nothing will go out until it is turned on' : ''}.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Who gets it</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {audience.isLoading ? (
                <Skeleton className="h-20" />
              ) : (
                <>
                  <p><span className="font-display text-3xl font-semibold tabular-nums">{eligible.length}</span> <span className="text-muted-foreground">will receive it</span></p>
                  {reasons.length > 0 && (
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {reasons.map(([r, n]) => <li key={r}>{n} left out: {r}</li>)}
                    </ul>
                  )}
                  {southAfrica && f.lawful_basis === 'legitimate_interest' && (
                    <p className="flex gap-1.5 rounded-md bg-warning/10 p-2 text-xs text-warning">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      Includes South African firms. South Africa's POPIA generally requires consent for direct marketing by email; consider excluding ZA or using consent only.
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {preview && (
            <Card>
              <CardHeader className="space-y-2 pb-3">
                <CardTitle className="text-base">Preview</CardTitle>
                <Select value={preview.lead_id} onValueChange={setPreviewLead}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    {eligible.slice(0, 200).map((a) => <SelectItem key={a.lead_id} value={a.lead_id}>{a.firm_name} · {a.email}</SelectItem>)}
                  </SelectContent>
                </Select>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="text-xs text-muted-foreground">To: {preview.email}</p>
                <p><b>{render(f.email_subject || '(no subject)', preview.firm_name, preview.contact_name)}</b></p>
                <p className="whitespace-pre-wrap rounded-md bg-muted/30 p-3 leading-relaxed">
                  {render(f.email_body || '(empty)', preview.firm_name, preview.contact_name)}
                  {'\n\n--\nDon\'t want emails from The Counsel? Unsubscribe: (personal link)'}
                </p>
              </CardContent>
            </Card>
          )}

          <Card className="p-4 text-xs text-muted-foreground">
            <p className="flex items-start gap-1.5"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> Do-not-contact people, suppressed addresses and domains are never emailed, and are checked again at the moment of sending.</p>
            <p className="mt-1.5 flex items-start gap-1.5"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> Each email has a one-click unsubscribe link; unsubscribes, bounces and spam complaints are blocked automatically.</p>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmLaunch}
        onOpenChange={setConfirmLaunch}
        title={`Send this campaign to ${eligible.length} recipient${eligible.length === 1 ? '' : 's'}?`}
        description={`Emails go out one every ${campaign.spacing_minutes} minute(s) from ${format(start, 'EEE d MMM, HH:mm')}, within the daily cap. You can stop it at any time; emails already sent cannot be recalled.`}
        confirmLabel="Launch"
        loading={act.isPending}
        onConfirm={async () => {
          await run('launch_campaign', 'Launched')
          setConfirmLaunch(false)
        }}
      />
      <ConfirmDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title="Stop this campaign?"
        description="Every email not yet sent is cancelled. Emails already sent are not affected."
        confirmLabel="Stop campaign"
        destructive
        loading={act.isPending}
        onConfirm={async () => {
          await run('cancel_campaign', 'Campaign stopped')
          setConfirmStop(false)
        }}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this draft?"
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={async () => {
          try {
            await del.mutateAsync(campaign.id)
            navigate('/platform/growth/campaigns')
          } catch (err) {
            toast.error('Could not delete', { description: errorMessage(err) })
          }
        }}
      />
    </div>
  )
}
