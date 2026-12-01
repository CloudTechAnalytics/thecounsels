import * as React from 'react'
import { format } from 'date-fns'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type {
  GrowthChannel,
  GrowthConfidence,
  GrowthContactRow,
  GrowthFirmRow,
  GrowthFirmType,
  GrowthFollowupRow,
  GrowthLostReason,
  GrowthPriority,
  GrowthSizeBand,
} from '@/shared/types/growth.types'
import { useFirms, usePlatformPeople, useSaveContact, useSaveFirm, useSaveFollowup } from '../hooks/use-growth'
import { EMAIL_RE } from '../lib/csv'
import { CHANNEL_LABEL, CONFIDENCE_LABEL, FIRM_TYPE_LABEL, LOST_REASON_LABEL, PRACTICE_AREAS, PRIORITY_META, SIZE_BANDS, SIZE_LABEL } from '../lib/constants'
import { ChipsInput, CountrySelect, Field, NONE, OwnerSelect } from './growth-ui'

const checkbox = 'h-4 w-4 accent-[hsl(var(--primary))]'

// ── Firm ──────────────────────────────────────────────────────────────────────
export function FirmFormDialog({
  open,
  onOpenChange,
  firm,
  onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  firm?: GrowthFirmRow | null
  onSaved?: (id: string) => void
}) {
  const save = useSaveFirm()
  const blank = {
    name: '',
    firm_type: 'law_firm' as GrowthFirmType,
    website: '',
    country: 'NG' as string | null,
    city: '',
    address: '',
    size_band: null as GrowthSizeBand | null,
    lawyer_count: '',
    lawyer_count_verified: false,
    practice_areas: [] as string[],
    public_email: '',
    public_phone: '',
    linkedin_url: '',
    research_source: '',
    researched_at: '',
    research_confidence: null as GrowthConfidence | null,
    notes: '',
  }
  const [f, setF] = React.useState(blank)
  React.useEffect(() => {
    if (!open) return
    setF(
      firm
        ? {
            name: firm.name,
            firm_type: firm.firm_type,
            website: firm.website ?? '',
            country: firm.country,
            city: firm.city ?? '',
            address: firm.address ?? '',
            size_band: firm.size_band,
            lawyer_count: firm.lawyer_count?.toString() ?? '',
            lawyer_count_verified: firm.lawyer_count_verified,
            practice_areas: firm.practice_areas,
            public_email: firm.public_email ?? '',
            public_phone: firm.public_phone ?? '',
            linkedin_url: firm.linkedin_url ?? '',
            research_source: firm.research_source ?? '',
            researched_at: firm.researched_at ?? '',
            research_confidence: firm.research_confidence,
            notes: firm.notes ?? '',
          }
        : { ...blank, researched_at: format(new Date(), 'yyyy-MM-dd') },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, firm])

  const submit = async () => {
    if (!f.name.trim()) return toast.error('Enter the firm name')
    if (f.public_email && !EMAIL_RE.test(f.public_email.trim())) return toast.error('The public email does not look right')
    try {
      const id = await save.mutateAsync({
        id: firm?.id,
        input: {
          ...f,
          lawyer_count: f.lawyer_count ? Number(f.lawyer_count) : null,
          researched_at: f.researched_at || null,
          lawyer_count_verified: f.lawyer_count ? f.lawyer_count_verified : false,
        },
      })
      toast.success(firm ? 'Firm updated' : 'Firm added')
      onOpenChange(false)
      onSaved?.(id)
    } catch (err) {
      toast.error('Could not save the firm', {
        description: String(errorMessage(err)).includes('firms_domain_key') ? 'Another firm already uses this website domain.' : errorMessage(err),
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{firm ? 'Edit firm' : 'Add firm'}</DialogTitle>
          <DialogDescription>Public business information only. Mark how sure you are, and where it came from.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Firm name *" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Type">
            <Select value={f.firm_type} onValueChange={(v) => setF({ ...f, firm_type: v as GrowthFirmType })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(FIRM_TYPE_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Website"><Input value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} placeholder="firm.com" /></Field>
          <Field label="Country"><CountrySelect value={f.country} onChange={(v) => setF({ ...f, country: v })} /></Field>
          <Field label="City"><Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
          <Field label="Address" className="sm:col-span-2"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label="Size">
            <Select value={f.size_band ?? NONE} onValueChange={(v) => setF({ ...f, size_band: v === NONE ? null : (v as GrowthSizeBand) })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not known</SelectItem>
                {SIZE_BANDS.map((s) => <SelectItem key={s} value={s}>{SIZE_LABEL[s]}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Number of lawyers">
            <div className="flex items-center gap-3">
              <Input type="number" min={0} className="w-28" value={f.lawyer_count} onChange={(e) => setF({ ...f, lawyer_count: e.target.value })} />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className={checkbox} disabled={!f.lawyer_count} checked={f.lawyer_count_verified} onChange={(e) => setF({ ...f, lawyer_count_verified: e.target.checked })} />
                Verified
              </label>
            </div>
          </Field>
          <Field label="Practice areas" className="sm:col-span-2"><ChipsInput value={f.practice_areas} onChange={(v) => setF({ ...f, practice_areas: v })} suggestions={PRACTICE_AREAS} /></Field>
          <Field label="Public email" hint="Only an address the firm publishes itself."><Input value={f.public_email} onChange={(e) => setF({ ...f, public_email: e.target.value })} placeholder="info@firm.com" /></Field>
          <Field label="Public phone"><Input value={f.public_phone} onChange={(e) => setF({ ...f, public_phone: e.target.value })} /></Field>
          <Field label="LinkedIn page" className="sm:col-span-2"><Input value={f.linkedin_url} onChange={(e) => setF({ ...f, linkedin_url: e.target.value })} /></Field>
          <Field label="Research source"><Input value={f.research_source} onChange={(e) => setF({ ...f, research_source: e.target.value })} placeholder="Firm website, NBA directory…" /></Field>
          <Field label="Date researched"><Input type="date" value={f.researched_at} onChange={(e) => setF({ ...f, researched_at: e.target.value })} /></Field>
          <Field label="Research confidence">
            <Select value={f.research_confidence ?? NONE} onValueChange={(v) => setF({ ...f, research_confidence: v === NONE ? null : (v as GrowthConfidence) })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not rated</SelectItem>
                {Object.entries(CONFIDENCE_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending}>{firm ? 'Save' : 'Add firm'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Contact ───────────────────────────────────────────────────────────────────
export function ContactFormDialog({
  open,
  onOpenChange,
  contact,
  firmId,
  onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  contact?: GrowthContactRow | null
  firmId?: string | null
  onSaved?: (id: string) => void
}) {
  const save = useSaveContact()
  const { data: firms = [] } = useFirms()
  const blank = {
    firm_id: null as string | null,
    full_name: '',
    job_title: '',
    is_decision_maker: false,
    email: '',
    email_verified: false,
    phone: '',
    phone_verified: false,
    linkedin_url: '',
    country: null as string | null,
    city: '',
    source: '',
    notes: '',
  }
  const [c, setC] = React.useState(blank)
  React.useEffect(() => {
    if (!open) return
    setC(
      contact
        ? {
            firm_id: contact.firm_id,
            full_name: contact.full_name,
            job_title: contact.job_title ?? '',
            is_decision_maker: contact.is_decision_maker,
            email: contact.email ?? '',
            email_verified: contact.email_verified,
            phone: contact.phone ?? '',
            phone_verified: contact.phone_verified,
            linkedin_url: contact.linkedin_url ?? '',
            country: contact.country,
            city: contact.city ?? '',
            source: contact.source ?? '',
            notes: contact.notes ?? '',
          }
        : { ...blank, firm_id: firmId ?? null },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact, firmId])

  const submit = async () => {
    if (!c.full_name.trim()) return toast.error('Enter their name')
    if (c.email && !EMAIL_RE.test(c.email.trim())) return toast.error('That email address does not look right')
    try {
      const id = await save.mutateAsync({ id: contact?.id, input: { ...c, email: c.email.trim().toLowerCase() || null } })
      toast.success(contact ? 'Contact updated' : 'Contact added')
      onOpenChange(false)
      onSaved?.(id)
    } catch (err) {
      toast.error('Could not save the contact', {
        description: String(errorMessage(err)).includes('contacts_email_key') ? 'Another contact already has this email.' : errorMessage(err),
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{contact ? 'Edit contact' : 'Add contact'}</DialogTitle>
          <DialogDescription>Collect only what you need to do business with them.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name *"><Input value={c.full_name} onChange={(e) => setC({ ...c, full_name: e.target.value })} /></Field>
          <Field label="Job title"><Input value={c.job_title} onChange={(e) => setC({ ...c, job_title: e.target.value })} /></Field>
          <Field label="Firm" className="sm:col-span-2">
            <Select value={c.firm_id ?? NONE} onValueChange={(v) => setC({ ...c, firm_id: v === NONE ? null : v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value={NONE}>No firm</SelectItem>
                {firms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Email"><Input type="email" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} /></Field>
          <Field label="Phone"><Input value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} placeholder="+234…" /></Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={checkbox} disabled={!c.email} checked={c.email_verified} onChange={(e) => setC({ ...c, email_verified: e.target.checked })} />
            Email verified
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={checkbox} disabled={!c.phone} checked={c.phone_verified} onChange={(e) => setC({ ...c, phone_verified: e.target.checked })} />
            Phone verified
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className={checkbox} checked={c.is_decision_maker} onChange={(e) => setC({ ...c, is_decision_maker: e.target.checked })} />
            Decision-maker (can approve buying software)
          </label>
          <Field label="LinkedIn profile URL" className="sm:col-span-2"><Input value={c.linkedin_url} onChange={(e) => setC({ ...c, linkedin_url: e.target.value })} /></Field>
          <Field label="Country"><CountrySelect value={c.country} onChange={(v) => setC({ ...c, country: v })} /></Field>
          <Field label="City"><Input value={c.city} onChange={(e) => setC({ ...c, city: e.target.value })} /></Field>
          <Field label="Where we got their details" className="sm:col-span-2"><Input value={c.source} onChange={(e) => setC({ ...c, source: e.target.value })} placeholder="Firm website team page, business card, inbound email…" /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending}>{contact ? 'Save' : 'Add contact'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Follow-up ─────────────────────────────────────────────────────────────────
/** Suggested follow-ups (templates). Nothing is sent — these are reminders for a person. */
export const FOLLOWUP_TEMPLATES: { key: string; title: string; channel: GrowthChannel; days: number }[] = [
  { key: 'initial_contact', title: 'Initial contact', channel: 'email', days: 0 },
  { key: 'no_response', title: 'Follow up — no response yet', channel: 'email', days: 4 },
  { key: 'demo_confirmation', title: 'Confirm the demo time', channel: 'whatsapp', days: 1 },
  { key: 'post_demo', title: 'Post-demo follow-up and proposal', channel: 'email', days: 1 },
  { key: 'trial_onboarding', title: 'Trial onboarding check-in', channel: 'phone', days: 2 },
  { key: 'trial_expiry', title: 'Trial ending — talk about plans', channel: 'phone', days: 10 },
  { key: 'conversion', title: 'Subscription decision follow-up', channel: 'email', days: 3 },
]

function toLocalInput(d: Date) {
  return format(d, "yyyy-MM-dd'T'HH:mm")
}

export function FollowupFormDialog({
  open,
  onOpenChange,
  leadId,
  contactId,
  followup,
  defaultEmail,
  prefill,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  leadId: string
  contactId?: string | null
  followup?: GrowthFollowupRow | null
  /** Pre-fills "To" when turning on automatic sending. */
  defaultEmail?: string | null
  /** New follow-up pre-filled from an assistant draft. */
  prefill?: { title: string; email_subject: string; email_body: string } | null
}) {
  const save = useSaveFollowup()
  const { data: people = [] } = usePlatformPeople()
  const [f, setF] = React.useState({
    title: '',
    channel: 'email' as GrowthChannel,
    due_at: '',
    priority: 'medium' as GrowthPriority,
    owner_id: null as string | null,
    notes: '',
    template_key: null as string | null,
    auto_send: false,
    email_to: '',
    email_subject: '',
    email_body: '',
  })
  const sent = Boolean(followup?.sent_at)
  React.useEffect(() => {
    if (!open) return
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(10, 0, 0, 0)
    setF(
      followup
        ? {
            title: followup.title,
            channel: followup.channel,
            due_at: toLocalInput(new Date(followup.due_at)),
            priority: followup.priority,
            owner_id: followup.owner_id,
            notes: followup.notes ?? '',
            template_key: followup.template_key,
            auto_send: followup.auto_send,
            email_to: followup.email_to ?? defaultEmail ?? '',
            email_subject: followup.email_subject ?? '',
            email_body: followup.email_body ?? '',
          }
        : {
            title: prefill?.title ?? '',
            channel: 'email',
            due_at: toLocalInput(tomorrow),
            priority: 'medium',
            owner_id: null,
            notes: '',
            template_key: null,
            // A drafted email is meant to be sent; the person still chooses when.
            auto_send: Boolean(prefill && defaultEmail),
            email_to: defaultEmail ?? '',
            email_subject: prefill?.email_subject ?? '',
            email_body: prefill?.email_body ?? '',
          },
    )
  }, [open, followup, defaultEmail, prefill])

  const applyTemplate = (key: string) => {
    const t = FOLLOWUP_TEMPLATES.find((x) => x.key === key)
    if (!t) return
    const due = new Date()
    due.setDate(due.getDate() + t.days)
    due.setHours(10, 0, 0, 0)
    setF({ ...f, title: t.title, channel: t.channel, due_at: toLocalInput(due), template_key: t.key })
  }

  const submit = async () => {
    if (!f.title.trim()) return toast.error('What needs to happen?')
    if (!f.due_at) return toast.error('Choose a due date')
    const auto = f.auto_send && f.channel === 'email'
    if (auto) {
      if (!EMAIL_RE.test(f.email_to.trim())) return toast.error('Enter the address to send to')
      if (!f.email_subject.trim()) return toast.error('Write a subject line')
      if (!f.email_body.trim()) return toast.error('Write the message')
    }
    try {
      await save.mutateAsync({
        id: followup?.id,
        input: {
          ...f,
          auto_send: auto,
          email_to: auto ? f.email_to.trim() : f.email_to.trim() || null,
          email_subject: f.email_subject.trim() || null,
          email_body: f.email_body.trim() || null,
          lead_id: leadId,
          contact_id: followup?.contact_id ?? contactId ?? null,
          due_at: new Date(f.due_at).toISOString(),
        },
      })
      toast.success(followup ? 'Follow-up updated' : 'Follow-up scheduled')
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not save the follow-up', { description: errorMessage(err) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{followup ? 'Edit follow-up' : 'Schedule a follow-up'}</DialogTitle>
          <DialogDescription>A reminder for a person to act. For email you can also have it sent automatically at the due time.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!followup && (
            <Field label="Start from a template" className="sm:col-span-2">
              <Select value={f.template_key ?? NONE} onValueChange={(v) => v !== NONE && applyTemplate(v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Blank</SelectItem>
                  {FOLLOWUP_TEMPLATES.map((t) => <SelectItem key={t.key} value={t.key}>{t.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label="What needs to happen *" className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Due"><Input type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} /></Field>
          <Field label="Channel">
            <Select value={f.channel} onValueChange={(v) => setF({ ...f, channel: v as GrowthChannel })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(CHANNEL_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={f.priority} onValueChange={(v) => setF({ ...f, priority: v as GrowthPriority })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(PRIORITY_META).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Owner" hint={followup ? undefined : 'Defaults to the lead owner.'}><OwnerSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} people={people} /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          {f.channel === 'email' && (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3 sm:col-span-2">
              {sent ? (
                <p className="text-sm text-success">Sent automatically {format(new Date(followup!.sent_at!), 'd MMM, HH:mm')} to {followup!.email_to}.</p>
              ) : (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className={`${checkbox} mt-0.5`} checked={f.auto_send} onChange={(e) => setF({ ...f, auto_send: e.target.checked })} />
                  <span>
                    <span className="font-medium">Send this email automatically at the due time</span>
                    <span className="block text-xs text-muted-foreground">Checked again against the do-not-contact list just before sending. Replies go to your inbox.</span>
                  </span>
                </label>
              )}
              {followup?.send_error && !sent && <p className="text-xs text-destructive">Last attempt failed: {followup.send_error}</p>}
              {(f.auto_send || sent) && (
                <div className="grid gap-3">
                  <Field label="To"><Input disabled={sent} value={f.email_to} onChange={(e) => setF({ ...f, email_to: e.target.value })} placeholder="info@firm.com" /></Field>
                  <Field label="Subject"><Input disabled={sent} value={f.email_subject} onChange={(e) => setF({ ...f, email_subject: e.target.value })} /></Field>
                  <Field label="Message" hint="Plain text. Links become clickable. Include a way to opt out, e.g. 'reply STOP'.">
                    <Textarea disabled={sent} rows={9} value={f.email_body} onChange={(e) => setF({ ...f, email_body: e.target.value })} />
                  </Field>
                </div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending}>{followup ? 'Save' : f.auto_send && f.channel === 'email' ? 'Schedule email' : 'Schedule'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Lost reason ───────────────────────────────────────────────────────────────
export function LostReasonDialog({
  open,
  onOpenChange,
  onConfirm,
  loading,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onConfirm: (reason: GrowthLostReason, note: string) => void
  loading?: boolean
}) {
  const [reason, setReason] = React.useState<GrowthLostReason>('no_response')
  const [note, setNote] = React.useState('')
  React.useEffect(() => {
    if (open) {
      setReason('no_response')
      setNote('')
    }
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mark as lost</DialogTitle>
          <DialogDescription>Why? This feeds the lost-opportunity report.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Reason">
            <Select value={reason} onValueChange={(v) => setReason(v as GrowthLostReason)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(LOST_REASON_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Note (optional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" loading={loading} onClick={() => onConfirm(reason, note)}>Mark lost</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
