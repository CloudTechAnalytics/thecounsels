import * as React from 'react'
import { format } from 'date-fns'
import { Plus, Trash2, Undo2 } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import type { AiConfig, AiProvider, GrowthSizeBand, GrowthSuppressionKind, OutreachConfig, ScoreItem, ScoringConfig, WebchatConfig } from '@/shared/types/growth.types'
import { AssistantStatusPill } from '../components/assistant-ui'
import {
  useAddSuppression,
  useGrowthCanAdmin,
  useImports,
  useOutreach,
  useSaveOutreach,
  useAiSettings,
  useSaveAi,
  useWebchatConfig,
  useSaveWebchatConfig,
  useWhatsapp,
  useSaveWhatsapp,
  useEmailEventCount,
  usePlatformPeople,
  useRemoveSuppression,
  useSaveScoring,
  useScoring,
  useSuppressions,
  useUndoImport,
} from '../hooks/use-growth'
import { COUNTRY_CODES, SIZE_BANDS, SIZE_LABEL, countryName } from '../lib/constants'
import { ChipsInput, Field, personName } from '../components/growth-ui'

const FACTORS: { key: ScoreItem['key']; label: string; help: string }[] = [
  { key: 'firm_fit', label: 'Target law firm fit', help: 'A law firm or chambers (60%) in a target country (40%).' },
  { key: 'size_fit', label: 'Firm size fit', help: 'Full points for ideal sizes, half for partial.' },
  { key: 'pain', label: 'Demonstrated operational pain', help: 'One recorded pain point earns 60%, two or more earn all.' },
  { key: 'decision_maker', label: 'Decision-maker identified', help: 'Someone at the firm is marked as a decision-maker.' },
  { key: 'verified_contact', label: 'Verified contact details', help: 'Verified email or phone; unverified details earn 30%.' },
  { key: 'interest', label: 'Demonstrated interest', help: 'Aware 25% · replied 50% · asked to meet 75% · demo/trial 100%.' },
]

function ScoringCard({ canAdmin }: { canAdmin: boolean }) {
  const { data, isLoading } = useScoring()
  const save = useSaveScoring()
  const [cfg, setCfg] = React.useState<ScoringConfig | null>(null)
  const [newCountry, setNewCountry] = React.useState('')
  React.useEffect(() => {
    if (data) setCfg(data.scoring)
  }, [data])

  if (isLoading || !cfg) return <Skeleton className="h-96" />
  const total = Object.values(cfg.weights).reduce((a, b) => a + (Number(b) || 0), 0)
  const dirty = JSON.stringify(cfg) !== JSON.stringify(data?.scoring)

  const toggleSize = (list: 'ideal_sizes' | 'partial_sizes', s: GrowthSizeBand) => {
    const other = list === 'ideal_sizes' ? 'partial_sizes' : 'ideal_sizes'
    const on = cfg[list].includes(s)
    setCfg({ ...cfg, [list]: on ? cfg[list].filter((x) => x !== s) : [...cfg[list], s], [other]: cfg[other].filter((x) => x !== s) })
  }

  const submit = async () => {
    if (total !== 100) return toast.error('Weights must add up to 100')
    try {
      await save.mutateAsync(cfg)
      toast.success('Scoring saved — every lead has been re-scored')
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Lead scoring</CardTitle>
        <p className="text-xs text-muted-foreground">
          Version {cfg.version}{data?.updated_at ? ` · changed ${format(new Date(data.updated_at), 'd MMM yyyy')}` : ''}. Saving re-scores every lead. The score measures fit and engagement — not buying intent.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          {FACTORS.map((f) => (
            <div key={f.key} className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium">{f.label}</p>
                <p className="text-xs text-muted-foreground">{f.help}</p>
              </div>
              <Input
                type="number"
                min={0}
                max={100}
                className="w-20 text-right tabular-nums"
                disabled={!canAdmin}
                value={cfg.weights[f.key]}
                onChange={(e) => setCfg({ ...cfg, weights: { ...cfg.weights, [f.key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } })}
              />
            </div>
          ))}
          <p className={cn('text-right text-sm font-medium tabular-nums', total === 100 ? 'text-success' : 'text-destructive')}>Total {total} / 100</p>
        </div>

        <Field label="Target countries" hint="Firms here get the full country share of 'Target law firm fit'.">
          <div className="flex flex-wrap gap-1.5">
            {cfg.target_countries.map((c) => (
              <Badge key={c} variant="secondary" className="gap-1">
                {countryName(c)}
                {canAdmin && <button type="button" aria-label={`Remove ${countryName(c)}`} onClick={() => setCfg({ ...cfg, target_countries: cfg.target_countries.filter((x) => x !== c) })}>×</button>}
              </Badge>
            ))}
          </div>
          {canAdmin && (
            <div className="flex max-w-sm gap-2">
              <Select value={newCountry} onValueChange={setNewCountry}>
                <SelectTrigger><SelectValue placeholder="Add a country" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {COUNTRY_CODES.filter((c) => !cfg.target_countries.includes(c)).map((c) => <SelectItem key={c} value={c}>{countryName(c)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" disabled={!newCountry} onClick={() => { setCfg({ ...cfg, target_countries: [...cfg.target_countries, newCountry] }); setNewCountry('') }}>Add</Button>
            </div>
          )}
        </Field>

        <Field label="Firm sizes" hint="Ideal sizes earn full 'Firm size fit' points, partial sizes earn half.">
          <div className="grid gap-2 sm:grid-cols-2">
            {SIZE_BANDS.map((s) => (
              <div key={s} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <span>{SIZE_LABEL[s]}</span>
                <span className="flex gap-1">
                  {(['ideal_sizes', 'partial_sizes'] as const).map((list) => (
                    <button
                      key={list}
                      type="button"
                      disabled={!canAdmin}
                      onClick={() => toggleSize(list, s)}
                      className={cn('rounded px-2 py-0.5 text-xs', cfg[list].includes(s) ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground', !canAdmin && 'cursor-default')}
                    >
                      {list === 'ideal_sizes' ? 'Ideal' : 'Partial'}
                    </button>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </Field>

        {canAdmin ? (
          <div className="flex justify-end gap-2">
            {dirty && <Button variant="ghost" onClick={() => setCfg(data!.scoring)}>Discard</Button>}
            <Button disabled={!dirty || total !== 100} loading={save.isPending} onClick={submit}>Save scoring</Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Only a platform owner or administrator can change scoring.</p>
        )}
      </CardContent>
    </Card>
  )
}

function SuppressionCard({ canAdmin }: { canAdmin: boolean }) {
  const { data = [], isLoading } = useSuppressions()
  const add = useAddSuppression()
  const remove = useRemoveSuppression()
  const [kind, setKind] = React.useState<GrowthSuppressionKind>('email')
  const [value, setValue] = React.useState('')
  const [reason, setReason] = React.useState('')
  const submit = async () => {
    if (value.trim().length < 3) return toast.error('Enter an email, phone number or domain')
    try {
      await add.mutateAsync({ kind, value: value.trim(), reason: reason.trim() || undefined })
      setValue('')
      setReason('')
      toast.success('Added to the do-not-contact list')
    } catch (err) {
      toast.error('Could not add', { description: String(errorMessage(err)).includes('duplicate') ? 'Already on the list.' : errorMessage(err) })
    }
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Do-not-contact list</CardTitle>
        <p className="text-xs text-muted-foreground">Kept even if the contact or lead is deleted, so a later import cannot make them contactable again.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Select value={kind} onValueChange={(v) => setKind(v as GrowthSuppressionKind)}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="email">Email</SelectItem>
              <SelectItem value="phone">Phone</SelectItem>
              <SelectItem value="domain">Domain</SelectItem>
            </SelectContent>
          </Select>
          <Input className="min-w-40 flex-1" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === 'domain' ? 'firm.com' : kind === 'phone' ? '+234…' : 'name@firm.com'} />
          <Input className="min-w-40 flex-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
          <Button variant="outline" onClick={submit} loading={add.isPending}><Plus className="h-4 w-4" /> Add</Button>
        </div>
        {isLoading ? (
          <Skeleton className="h-20" />
        ) : data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No email, phone or domain is suppressed yet. (People with no email or phone show their do-not-contact flag on the contact itself.)</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {data.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <Badge variant="muted" className="mr-2">{s.kind}</Badge>
                  {s.value}
                  {s.reason && <span className="ml-2 text-xs text-muted-foreground">{s.reason}</span>}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {format(new Date(s.created_at), 'd MMM yyyy')}
                  {canAdmin && (
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove" onClick={async () => {
                      try { await remove.mutateAsync(s.id); toast.success('Removed') } catch (err) { toast.error('Could not remove', { description: errorMessage(err) }) }
                    }}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

const PROVIDERS: { value: AiProvider; label: string; help: string }[] = [
  { value: 'rule_based', label: 'Rule-based (no AI)', help: 'Free and always available. Answers by quoting the Knowledge Base and filling approved templates.' },
  { value: 'groq', label: 'Groq', help: 'Needs the GROQ_GROWTH_API_KEY secret (free tier available, with rate limits). Default model openai/gpt-oss-120b.' },
  { value: 'gemini', label: 'Google Gemini', help: 'Needs the GEMINI_GROWTH_API_KEY secret. On the free tier Google may use what is sent to improve its products; keep "share lead details" off.' },
  { value: 'ollama', label: 'Ollama (self-hosted)', help: 'Needs a public HTTPS address for your Ollama server. A model on your own laptop is not reachable from the live app.' },
]

function AiCard({ canAdmin }: { canAdmin: boolean }) {
  const { data } = useAiSettings()
  const save = useSaveAi()
  const [a, setA] = React.useState<AiConfig | null>(null)
  React.useEffect(() => { if (data) setA(data) }, [data])
  if (!a) return <Skeleton className="h-48" />
  const dirty = JSON.stringify(a) !== JSON.stringify(data)
  const p = PROVIDERS.find((x) => x.value === a.provider)
  return (
    <Card>
      <CardHeader className="space-y-2 pb-3">
        <CardTitle className="text-base">Sales assistant engine</CardTitle>
        <AssistantStatusPill />
      </CardHeader>
      <CardContent className="space-y-4">
        <Field label="Answer with" hint={p?.help}>
          <Select disabled={!canAdmin} value={a.provider} onValueChange={(v) => setA({ ...a, provider: v as AiProvider })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{PROVIDERS.map((x) => <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        {a.provider !== 'rule_based' && (
          <>
            <Field label="Model" hint="Leave blank for the default."><Input disabled={!canAdmin} value={a.model ?? ''} onChange={(e) => setA({ ...a, model: e.target.value.trim() || null })} /></Field>
            {a.provider === 'ollama' && (
              <Field label="Ollama address"><Input disabled={!canAdmin} value={a.ollama_url ?? ''} onChange={(e) => setA({ ...a, ollama_url: e.target.value.trim() || null })} placeholder="https://ollama.example.com" /></Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="AI calls per day"><Input disabled={!canAdmin} type="number" min={1} max={5000} value={a.daily_limit} onChange={(e) => setA({ ...a, daily_limit: Math.max(1, Number(e.target.value) || 1) })} /></Field>
              <Field label="Timeout (seconds)"><Input disabled={!canAdmin} type="number" min={3} max={45} value={Math.round(a.timeout_ms / 1000)} onChange={(e) => setA({ ...a, timeout_ms: Math.max(3, Math.min(45, Number(e.target.value) || 20)) * 1000 })} /></Field>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" disabled={!canAdmin} className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]" checked={a.share_lead_details} onChange={(e) => setA({ ...a, share_lead_details: e.target.checked })} />
              <span>
                <span className="font-medium">Share lead details with the AI for email drafts</span>
                <span className="block text-xs text-muted-foreground">Firm name, city, contact first name and job title, stage, pain points and recent notes. Never emails or phone numbers. Off: drafts are filled from templates without AI.</span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground">If the AI fails, is slow, hits the daily limit, or states a figure that is not in the Knowledge Base, the rule-based answer is used instead.</p>
          </>
        )}
        {canAdmin && dirty && (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setA(data!)}>Discard</Button>
            <Button loading={save.isPending} onClick={async () => {
              try { await save.mutateAsync(a); toast.success('Assistant settings saved') } catch (err) { toast.error('Could not save', { description: errorMessage(err) }) }
            }}>Save</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ChannelsCard({ canAdmin }: { canAdmin: boolean }) {
  const { data: wa } = useWhatsapp()
  const save = useSaveWhatsapp()
  const { data: events = 0 } = useEmailEventCount()
  const [num, setNum] = React.useState('')
  React.useEffect(() => { if (wa) setNum(wa.business_number) }, [wa])
  const webhook = `${import.meta.env.VITE_SUPABASE_URL ?? ''}/functions/v1/growth-email-events`
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Channels</CardTitle></CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div className="space-y-2">
          <p className="font-medium">Email delivery tracking {events > 0 ? <Badge variant="success" className="ml-1">connected · {events} events</Badge> : <Badge variant="muted" className="ml-1">not connected</Badge>}</p>
          <p className="text-xs text-muted-foreground">
            Lets the app see bounces and spam complaints (and block those addresses automatically) and mark campaign emails as delivered.
            In the Resend dashboard: <b>Webhooks → Add endpoint</b>, paste the address below, tick email.delivered, email.bounced and email.complained, then give the signing secret to your developer to set as <code>RESEND_WEBHOOK_SECRET</code>.
          </p>
          <div className="flex gap-2">
            <Input readOnly value={webhook} className="font-mono text-xs" />
            <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(webhook).then(() => toast.success('Copied'))}>Copy</Button>
          </div>
        </div>
        <div className="space-y-2">
          <p className="font-medium">WhatsApp Business</p>
          <p className="text-xs text-muted-foreground">
            Today: the WhatsApp button on a lead opens a chat with your draft in your own WhatsApp Business app; you press send, then log it. Fully automatic WhatsApp (and the website chat answering on WhatsApp) needs the official WhatsApp Business Platform from Meta: a verified Meta Business account, the number moved onto the platform, approved message templates, and a per-conversation fee for messages you start.
          </p>
          <Field label="Your business number">
            <div className="flex gap-2">
              <Input disabled={!canAdmin} value={num} onChange={(e) => setNum(e.target.value)} />
              {canAdmin && wa && num !== wa.business_number && (
                <Button size="sm" loading={save.isPending} onClick={async () => {
                  try { await save.mutateAsync({ ...wa, business_number: num.trim() }); toast.success('Saved') } catch (err) { toast.error('Could not save', { description: errorMessage(err) }) }
                }}>Save</Button>
              )}
            </div>
          </Field>
          <p className="text-xs">Official API: <Badge variant={wa?.cloud_api_ready ? 'success' : 'muted'}>{wa?.cloud_api_ready ? 'connected' : 'not set up yet'}</Badge></p>
        </div>
      </CardContent>
    </Card>
  )
}

function WebchatCard({ canAdmin }: { canAdmin: boolean }) {
  const { data } = useWebchatConfig()
  const save = useSaveWebchatConfig()
  const [c, setC] = React.useState<WebchatConfig | null>(null)
  React.useEffect(() => { if (data) setC(data) }, [data])
  if (!c) return <Skeleton className="h-48" />
  const dirty = JSON.stringify(c) !== JSON.stringify(data)
  const submit = async (next: WebchatConfig, msg: string) => {
    try {
      await save.mutateAsync(next)
      setC(next)
      toast.success(msg)
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Website chat</CardTitle>
        <p className="text-xs text-muted-foreground">The chat button on thecounsels.org. It answers only from published product articles (never objection notes or templates), and visitors who leave their details with consent become leads.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className={cn('flex items-center justify-between rounded-lg border p-3', c.enabled ? 'border-success/40 bg-success/5' : 'bg-muted/30')}>
          <div>
            <p className="text-sm font-medium">{c.enabled ? 'Chat is ON' : 'Chat is OFF'}</p>
            <p className="text-xs text-muted-foreground">{c.enabled ? 'Visitors see the chat button.' : 'The chat button is hidden on the website.'}</p>
          </div>
          {canAdmin && (
            <Button variant={c.enabled ? 'outline' : 'default'} loading={save.isPending} onClick={() => submit({ ...c, enabled: !c.enabled }, c.enabled ? 'Website chat switched off' : 'Website chat is live')}>
              {c.enabled ? 'Switch off' : 'Turn on'}
            </Button>
          )}
        </div>
        <Field label="Greeting"><Textarea disabled={!canAdmin} rows={3} value={c.greeting} onChange={(e) => setC({ ...c, greeting: e.target.value })} /></Field>
        <Field label="Email new chat leads to"><Input disabled={!canAdmin} value={c.notify_email ?? ''} onChange={(e) => setC({ ...c, notify_email: e.target.value.trim() || null })} /></Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" disabled={!canAdmin} className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]" checked={c.use_ai} onChange={(e) => setC({ ...c, use_ai: e.target.checked })} />
          <span>
            <span className="font-medium">Use the AI engine for website answers</span>
            <span className="block text-xs text-muted-foreground">Only when an AI engine is set up below. Same rules: product articles only, figures checked, rule-based fallback. Visitor questions are sent to the AI provider.</span>
          </span>
        </label>
        <Field label="Websites allowed to use the chat" hint="Exact addresses, e.g. https://thecounsels.org">
          <ChipsInput value={c.allowed_origins} onChange={(v) => setC({ ...c, allowed_origins: v })} />
        </Field>
        {canAdmin && dirty && (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setC(data!)}>Discard</Button>
            <Button loading={save.isPending} onClick={() => submit(c, 'Saved')}>Save</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function OutreachCard({ canAdmin }: { canAdmin: boolean }) {
  const { data } = useOutreach()
  const save = useSaveOutreach()
  const [o, setO] = React.useState<OutreachConfig | null>(null)
  React.useEffect(() => { if (data) setO(data) }, [data])
  if (!o) return <Skeleton className="h-48" />
  const dirty = JSON.stringify(o) !== JSON.stringify(data)
  const submit = async (next: OutreachConfig, msg: string) => {
    try {
      await save.mutateAsync(next)
      setO(next)
      toast.success(msg)
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Automatic follow-up emails</CardTitle>
        <p className="text-xs text-muted-foreground">Follow-ups marked "send automatically" go out at their due time (checked every 5 minutes), after a fresh do-not-contact check.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className={cn('flex items-center justify-between rounded-lg border p-3', o.auto_send_enabled ? 'border-success/40 bg-success/5' : 'bg-muted/30')}>
          <div>
            <p className="text-sm font-medium">{o.auto_send_enabled ? 'Sending is ON' : 'Sending is OFF'}</p>
            <p className="text-xs text-muted-foreground">{o.auto_send_enabled ? 'Due emails are being sent.' : 'Nothing is sent; scheduled emails wait.'}</p>
          </div>
          {canAdmin && (
            <Button
              variant={o.auto_send_enabled ? 'outline' : 'default'}
              loading={save.isPending}
              onClick={() => submit({ ...o, auto_send_enabled: !o.auto_send_enabled }, o.auto_send_enabled ? 'Automatic sending paused' : 'Automatic sending is on')}
            >
              {o.auto_send_enabled ? 'Pause sending' : 'Turn on'}
            </Button>
          )}
        </div>
        <Field label="Send as" hint="Must be an address on a domain verified with the email service (thecounsels.org)."><Input disabled={!canAdmin} value={o.from} onChange={(e) => setO({ ...o, from: e.target.value })} /></Field>
        <Field label="Replies go to"><Input disabled={!canAdmin} value={o.reply_to} onChange={(e) => setO({ ...o, reply_to: e.target.value })} /></Field>
        <Field label="Most emails per day"><Input disabled={!canAdmin} type="number" min={1} max={500} className="w-28" value={o.daily_cap} onChange={(e) => setO({ ...o, daily_cap: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} /></Field>
        {canAdmin && dirty && (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setO(data!)}>Discard</Button>
            <Button loading={save.isPending} onClick={() => submit(o, 'Saved')}>Save</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ImportsCard() {
  const { data = [], isLoading } = useImports()
  const { data: people = [] } = usePlatformPeople()
  const undo = useUndoImport()
  const byId = new Map(people.map((p) => [p.id, p]))
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Recent imports</CardTitle></CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-20" />
        ) : data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No imports yet.</p>
        ) : (
          <ul className="divide-y">
            {data.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>
                  <span className="font-medium">{b.file_name ?? 'Import'}</span>
                  <span className="block text-xs text-muted-foreground">
                    {format(new Date(b.created_at), 'd MMM yyyy, HH:mm')} · {personName(b.created_by ? byId.get(b.created_by) : null)} · {b.created_count} new, {b.merged_count} merged, {b.skipped_count} skipped
                  </span>
                </span>
                {b.undone_at ? (
                  <Badge variant="muted">Undone</Badge>
                ) : (
                  <Button size="sm" variant="ghost" loading={undo.isPending} onClick={async () => {
                    try { const r = await undo.mutateAsync(b.id); toast.success('Import undone', { description: `Removed ${r.leads} leads, ${r.contacts} contacts, ${r.firms} firms.` }) } catch (err) { toast.error('Could not undo', { description: errorMessage(err) }) }
                  }}><Undo2 className="h-4 w-4" /> Undo</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export function GrowthSettingsPage() {
  const { data: canAdmin = false } = useGrowthCanAdmin()
  return (
    <div>
      <PageHeader title="Growth Settings" description="How leads are scored, who must never be contacted, and import history." />
      <div className="grid gap-6 xl:grid-cols-2">
        <ScoringCard canAdmin={canAdmin} />
        <div className="space-y-6">
          <WebchatCard canAdmin={canAdmin} />
          <ChannelsCard canAdmin={canAdmin} />
          <OutreachCard canAdmin={canAdmin} />
          <AiCard canAdmin={canAdmin} />
          <SuppressionCard canAdmin={canAdmin} />
          <ImportsCard />
        </div>
      </div>
    </div>
  )
}
