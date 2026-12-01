import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/features/auth/context/auth-provider'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { GrowthFirmType, GrowthInterest, GrowthSizeBand, GrowthSource, GrowthStage } from '@/shared/types/growth.types'
import { useContacts, useCreateLead, useFirms, useLeads, usePlanOptions, usePlatformPeople, useUpdateLead } from '../hooks/use-growth'
import { EMAIL_RE } from '../lib/csv'
import {
  FIRM_TYPE_LABEL,
  INTEREST_LABEL,
  PAIN_POINTS,
  PIPELINE_STAGES,
  SIZE_BANDS,
  SIZE_LABEL,
  SOURCES,
  SOURCE_LABEL,
  STAGE_META,
  isOpenStage,
} from '../lib/constants'
import { ChipsInput, CountrySelect, Field, NONE, OwnerSelect, Segmented } from './growth-ui'
import { formatNaira } from '@/shared/lib/format'

export type LeadPrefill = {
  firmId?: string
  firmName?: string
  website?: string | null
  organizationId?: string
  source?: GrowthSource
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

export function LeadFormDialog({ open, onOpenChange, prefill }: { open: boolean; onOpenChange: (o: boolean) => void; prefill?: LeadPrefill }) {
  const navigate = useNavigate()
  const { userId } = useAuth()
  const { data: firms = [] } = useFirms()
  const { data: leads = [] } = useLeads()
  const { data: people = [] } = usePlatformPeople()
  const { data: plans = [] } = usePlanOptions()
  const create = useCreateLead()
  const update = useUpdateLead()

  const [firmMode, setFirmMode] = React.useState<'new' | 'existing'>('new')
  const [firmId, setFirmId] = React.useState<string>(NONE)
  const [firm, setFirm] = React.useState({ name: '', firm_type: 'law_firm' as GrowthFirmType, website: '', country: 'NG' as string | null, city: '', size_band: null as GrowthSizeBand | null })
  const [contactId, setContactId] = React.useState<string>(NONE)
  const [contact, setContact] = React.useState({ full_name: '', job_title: '', email: '', phone: '', linkedin_url: '', is_decision_maker: false, email_verified: false })
  const [lead, setLead] = React.useState({
    stage: 'new' as GrowthStage,
    owner_id: userId as string | null,
    source: 'other' as GrowthSource,
    source_detail: '',
    interest_level: 'none' as GrowthInterest,
    pain_points: [] as string[],
    expected_plan_id: null as string | null,
    expected_seats: '',
    tags: [] as string[],
    research_notes: '',
  })

  React.useEffect(() => {
    if (!open) return
    setFirmMode(prefill?.firmId ? 'existing' : 'new')
    setFirmId(prefill?.firmId ?? NONE)
    setFirm((f) => ({ ...f, name: prefill?.firmName ?? '', website: prefill?.website ?? '', city: '', size_band: null }))
    setContactId(NONE)
    setContact({ full_name: '', job_title: '', email: '', phone: '', linkedin_url: '', is_decision_maker: false, email_verified: false })
    setLead((l) => ({ ...l, stage: prefill?.organizationId ? 'trial' : 'new', owner_id: userId, source: prefill?.source ?? 'other', source_detail: '', pain_points: [], tags: [], research_notes: '', interest_level: prefill?.organizationId ? 'demo_or_trial' : 'none' }))
  }, [open, prefill, userId])

  const openLeadFirmIds = React.useMemo(() => new Set(leads.filter((l) => isOpenStage(l.stage)).map((l) => l.firm_id)), [leads])
  const { data: firmContacts = [] } = useContacts(firmMode === 'existing' && firmId !== NONE ? firmId : undefined)
  const contactsForFirm = firmMode === 'existing' && firmId !== NONE ? firmContacts : []

  // Duplicate hint while typing a new firm name.
  const similar = React.useMemo(() => {
    const q = firm.name.trim().toLowerCase()
    if (firmMode !== 'new' || q.length < 3) return []
    return firms.filter((f) => f.name.toLowerCase().includes(q) || q.includes(f.name.toLowerCase())).slice(0, 3)
  }, [firm.name, firms, firmMode])

  const submit = async () => {
    if (firmMode === 'new' && !firm.name.trim()) return toast.error('Enter the firm name')
    if (firmMode === 'existing' && firmId === NONE) return toast.error('Choose a firm')
    if (firmMode === 'existing' && openLeadFirmIds.has(firmId)) return toast.error('That firm already has an open lead')
    if (contact.email && !EMAIL_RE.test(contact.email.trim())) return toast.error('That email address does not look right')
    if (contactId === NONE && !contact.full_name.trim() && (contact.email || contact.phone)) return toast.error("Add the contact's name")
    try {
      const id = await create.mutateAsync({
        firm: firmMode === 'existing' ? { id: firmId } : { ...firm },
        contact:
          contactId !== NONE ? { id: contactId } : contact.full_name.trim() ? { ...contact, email: contact.email.trim().toLowerCase() || null } : null,
        lead: {
          ...lead,
          expected_seats: lead.expected_seats ? Number(lead.expected_seats) : null,
        },
      })
      if (prefill?.organizationId) {
        await update.mutateAsync({ id, patch: { organization_id: prefill.organizationId } })
      }
      toast.success('Lead created')
      onOpenChange(false)
      navigate(`/platform/growth/leads/${id}`)
    } catch (err) {
      toast.error('Could not create the lead', { description: errorMessage(err) })
    }
  }

  const plan = plans.find((p) => p.id === lead.expected_plan_id)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New lead</DialogTitle>
          <DialogDescription>A sales opportunity with one firm. Record only what you have verified — guesses go in the notes.</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <Section title="Firm">
            <Segmented
              value={firmMode}
              onChange={(v) => {
                setFirmMode(v)
                setContactId(NONE)
              }}
              options={[
                { value: 'new', label: 'New firm' },
                { value: 'existing', label: 'Existing firm' },
              ]}
            />
            {firmMode === 'existing' ? (
              <Field label="Firm">
                <Select value={firmId} onValueChange={(v) => { setFirmId(v); setContactId(NONE) }}>
                  <SelectTrigger><SelectValue placeholder="Choose a firm" /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value={NONE}>Choose a firm</SelectItem>
                    {firms.map((f) => (
                      <SelectItem key={f.id} value={f.id} disabled={openLeadFirmIds.has(f.id)}>
                        {f.name}{openLeadFirmIds.has(f.id) ? ' — has an open lead' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Firm name *" className="sm:col-span-2">
                  <Input value={firm.name} onChange={(e) => setFirm({ ...firm, name: e.target.value })} placeholder="e.g. Babalakin & Co." autoFocus />
                  {similar.length > 0 && (
                    <p className="text-xs text-warning">Similar firms already recorded: {similar.map((s) => s.name).join(', ')} — consider "Existing firm".</p>
                  )}
                </Field>
                <Field label="Type">
                  <Select value={firm.firm_type} onValueChange={(v) => setFirm({ ...firm, firm_type: v as GrowthFirmType })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(FIRM_TYPE_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Website">
                  <Input value={firm.website} onChange={(e) => setFirm({ ...firm, website: e.target.value })} placeholder="firm.com" />
                </Field>
                <Field label="Country">
                  <CountrySelect value={firm.country} onChange={(v) => setFirm({ ...firm, country: v })} />
                </Field>
                <Field label="City">
                  <Input value={firm.city} onChange={(e) => setFirm({ ...firm, city: e.target.value })} placeholder="Lagos" />
                </Field>
                <Field label="Size">
                  <Select value={firm.size_band ?? NONE} onValueChange={(v) => setFirm({ ...firm, size_band: v === NONE ? null : (v as GrowthSizeBand) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not known</SelectItem>
                      {SIZE_BANDS.map((s) => <SelectItem key={s} value={s}>{SIZE_LABEL[s]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            )}
          </Section>

          <Section title="Main contact (optional)">
            {contactsForFirm.length > 0 && (
              <Field label="Existing contact">
                <Select value={contactId} onValueChange={setContactId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Add a new contact below</SelectItem>
                    {contactsForFirm.map((c) => <SelectItem key={c.id} value={c.id}>{c.full_name}{c.job_title ? ` · ${c.job_title}` : ''}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {contactId === NONE && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Full name"><Input value={contact.full_name} onChange={(e) => setContact({ ...contact, full_name: e.target.value })} /></Field>
                <Field label="Job title"><Input value={contact.job_title} onChange={(e) => setContact({ ...contact, job_title: e.target.value })} placeholder="Managing Partner" /></Field>
                <Field label="Email"><Input type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></Field>
                <Field label="Phone"><Input value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} placeholder="+234…" /></Field>
                <Field label="LinkedIn profile URL" className="sm:col-span-2"><Input value={contact.linkedin_url} onChange={(e) => setContact({ ...contact, linkedin_url: e.target.value })} /></Field>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={contact.is_decision_maker} onChange={(e) => setContact({ ...contact, is_decision_maker: e.target.checked })} />
                  Decision-maker
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={contact.email_verified} disabled={!contact.email} onChange={(e) => setContact({ ...contact, email_verified: e.target.checked })} />
                  Email verified (they replied from it, or it is on their site)
                </label>
              </div>
            )}
          </Section>

          <Section title="Opportunity">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Source">
                <Select value={lead.source} onValueChange={(v) => setLead({ ...lead, source: v as GrowthSource })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{SOURCES.map((s) => <SelectItem key={s} value={s}>{SOURCE_LABEL[s]}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Source detail"><Input value={lead.source_detail} onChange={(e) => setLead({ ...lead, source_detail: e.target.value })} placeholder="e.g. referred by Bola Ajibola" /></Field>
              <Field label="Stage">
                <Select value={lead.stage} onValueChange={(v) => setLead({ ...lead, stage: v as GrowthStage })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{PIPELINE_STAGES.filter((s) => s !== 'customer').map((s) => <SelectItem key={s} value={s}>{STAGE_META[s].label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Owner"><OwnerSelect value={lead.owner_id} onChange={(v) => setLead({ ...lead, owner_id: v })} people={people} /></Field>
              <Field label="Interest shown" className="sm:col-span-2">
                <Select value={lead.interest_level} onValueChange={(v) => setLead({ ...lead, interest_level: v as GrowthInterest })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(INTEREST_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Operational pain they mentioned" className="sm:col-span-2" hint="Only what they told you or you saw — this drives the score.">
                <ChipsInput value={lead.pain_points} onChange={(v) => setLead({ ...lead, pain_points: v })} suggestions={PAIN_POINTS} />
              </Field>
              <Field label="Likely plan" hint={plan?.price_monthly ? `List price ${formatNaira(plan.price_monthly)}/month — used as an estimate` : undefined}>
                <Select value={lead.expected_plan_id ?? NONE} onValueChange={(v) => setLead({ ...lead, expected_plan_id: v === NONE ? null : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not known</SelectItem>
                    {plans.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Likely seats"><Input type="number" min={1} value={lead.expected_seats} onChange={(e) => setLead({ ...lead, expected_seats: e.target.value })} /></Field>
              <Field label="Tags" className="sm:col-span-2"><ChipsInput value={lead.tags} onChange={(v) => setLead({ ...lead, tags: v })} /></Field>
              <Field label="Research notes" className="sm:col-span-2">
                <Textarea rows={3} value={lead.research_notes} onChange={(e) => setLead({ ...lead, research_notes: e.target.value })} placeholder="What you know, and where you found it." />
              </Field>
            </div>
          </Section>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={create.isPending || update.isPending}>Create lead</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
