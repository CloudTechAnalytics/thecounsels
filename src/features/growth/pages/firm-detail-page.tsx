import * as React from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { format } from 'date-fns'
import { ArrowLeft, ExternalLink, Pencil, Plus, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { GrowthContactRow } from '@/shared/types/growth.types'
import {
  isSuppressed,
  useActivities,
  useClearDoNotContact,
  useContacts,
  useDeleteFirm,
  useFirm,
  useGrowthCanAdmin,
  useLeads,
  usePlatformPeople,
  useSuppressions,
} from '../hooks/use-growth'
import { CONFIDENCE_LABEL, FIRM_TYPE_LABEL, SIZE_LABEL, countryName, isOpenStage } from '../lib/constants'
import { ContactFormDialog, FirmFormDialog } from '../components/record-dialogs'
import { LeadFormDialog } from '../components/lead-form-dialog'
import { ActivityTimeline } from '../components/activity-timeline'
import { ScorePill, StageBadge } from '../components/growth-ui'

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || '—'}</dd>
    </div>
  )
}

const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)

export function FirmDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data: firm, isLoading, error } = useFirm(id)
  const { data: contacts = [] } = useContacts(id)
  const { data: leads = [] } = useLeads()
  const { data: suppressions = [] } = useSuppressions()
  const { data: people = [] } = usePlatformPeople()
  const { data: canAdmin } = useGrowthCanAdmin()
  const activities = useActivities({ firmId: id })
  const del = useDeleteFirm()
  const clearDnc = useClearDoNotContact()
  const [editing, setEditing] = React.useState(false)
  const [contactOpen, setContactOpen] = React.useState(false)
  const [editingContact, setEditingContact] = React.useState<GrowthContactRow | null>(null)
  const [leadOpen, setLeadOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)

  if (isLoading) return <Skeleton className="h-96" />
  if (error) return <Card className="p-6 text-sm text-destructive">Could not load this firm: {errorMessage(error)}</Card>
  if (!firm) return <Card className="p-8 text-center"><p className="font-medium">Firm not found</p><Button asChild variant="link"><Link to="/platform/growth/firms">Back</Link></Button></Card>

  const firmLeads = leads.filter((l) => l.firm_id === firm.id)
  const hasOpen = firmLeads.some((l) => isOpenStage(l.stage))

  return (
    <div className="space-y-6">
      <div>
        <Link to="/platform/growth/firms" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Firms</Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{firm.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {FIRM_TYPE_LABEL[firm.firm_type]} · {[firm.city, firm.country && countryName(firm.country)].filter(Boolean).join(', ') || 'Location not recorded'}
            </p>
          </div>
          <div className="flex gap-2">
            {!hasOpen && <Button variant="outline" onClick={() => setLeadOpen(true)}><Plus className="h-4 w-4" /> New lead</Button>}
            <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Edit</Button>
            {canAdmin && <Button variant="ghost" size="icon" aria-label="Delete firm" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" /></Button>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">People</CardTitle>
              <Button size="sm" variant="outline" onClick={() => { setEditingContact(null); setContactOpen(true) }}><Plus className="h-4 w-4" /> Add contact</Button>
            </CardHeader>
            <CardContent>
              {contacts.length === 0 ? (
                <p className="text-sm text-muted-foreground">No contacts recorded. Look for the managing partner or head of chambers first.</p>
              ) : (
                <ul className="divide-y">
                  {contacts.map((c) => {
                    const dnc = isSuppressed(c, suppressions)
                    return (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <button type="button" className="min-w-0 text-left" onClick={() => { setEditingContact(c); setContactOpen(true) }}>
                          <p className="text-sm font-medium">{c.full_name}</p>
                          <p className="text-xs text-muted-foreground">{[c.job_title, c.email, c.phone].filter(Boolean).join(' · ') || 'No details'}</p>
                        </button>
                        <div className="flex items-center gap-1.5">
                          {c.is_decision_maker && <Badge>Decision-maker</Badge>}
                          {dnc && <Badge variant="destructive"><ShieldAlert className="mr-1 h-3 w-3" />Do not contact</Badge>}
                          {dnc && canAdmin && (
                            <Button size="sm" variant="ghost" loading={clearDnc.isPending} onClick={async () => {
                              try { await clearDnc.mutateAsync(c.id); toast.success('Suppression removed') } catch (err) { toast.error('Could not lift', { description: errorMessage(err) }) }
                            }}><ShieldCheck className="h-4 w-4" /> Lift</Button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Opportunities</CardTitle></CardHeader>
            <CardContent>
              {firmLeads.length === 0 ? (
                <p className="text-sm text-muted-foreground">No lead yet.</p>
              ) : (
                <ul className="divide-y">
                  {firmLeads.map((l) => (
                    <li key={l.id}>
                      <Link to={`/platform/growth/leads/${l.id}`} className="flex items-center justify-between gap-2 py-2.5 hover:text-primary">
                        <span className="text-sm">Opened {format(new Date(l.created_at), 'd MMM yyyy')}{l.contact ? ` · ${l.contact.full_name}` : ''}</span>
                        <span className="flex items-center gap-2"><ScorePill score={l.score} /><StageBadge stage={l.stage} /></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">History</CardTitle></CardHeader>
            <CardContent><ActivityTimeline activities={activities.data ?? []} loading={activities.isLoading} people={people} /></CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader className="pb-3"><CardTitle className="text-base">Research</CardTitle></CardHeader>
          <CardContent>
            <dl className="space-y-3">
              <Fact label="Website">{firm.website && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={safeUrl(firm.website)} target="_blank" rel="noopener noreferrer">{firm.domain ?? firm.website}<ExternalLink className="h-3 w-3" /></a>}</Fact>
              <Fact label="Size">{firm.size_band && SIZE_LABEL[firm.size_band]}</Fact>
              <Fact label="Number of lawyers">{firm.lawyer_count != null && <>{firm.lawyer_count} {firm.lawyer_count_verified ? <Badge variant="success">verified</Badge> : <Badge variant="muted">unverified</Badge>}</>}</Fact>
              <Fact label="Practice areas">{firm.practice_areas.length > 0 && <span className="flex flex-wrap gap-1">{firm.practice_areas.map((p) => <Badge key={p} variant="secondary">{p}</Badge>)}</span>}</Fact>
              <Fact label="Public email">{firm.public_email}</Fact>
              <Fact label="Public phone">{firm.public_phone}</Fact>
              <Fact label="Address">{firm.address}</Fact>
              <Fact label="LinkedIn">{firm.linkedin_url && <a className="text-primary hover:underline" href={safeUrl(firm.linkedin_url)} target="_blank" rel="noopener noreferrer">Open page</a>}</Fact>
              <Fact label="Source">{firm.research_source}</Fact>
              <Fact label="Researched">{firm.researched_at && format(new Date(firm.researched_at), 'd MMM yyyy')}</Fact>
              <Fact label="Confidence">{firm.research_confidence && CONFIDENCE_LABEL[firm.research_confidence]}</Fact>
              <Fact label="Notes">{firm.notes && <span className="whitespace-pre-wrap">{firm.notes}</span>}</Fact>
              {firm.organization_id && <Fact label="On The Counsel"><Link className="text-primary hover:underline" to={`/platform/organizations/${firm.organization_id}`}>Signed up — open organisation</Link></Fact>}
            </dl>
          </CardContent>
        </Card>
      </div>

      <FirmFormDialog open={editing} onOpenChange={setEditing} firm={firm} />
      <ContactFormDialog open={contactOpen} onOpenChange={setContactOpen} contact={editingContact} firmId={firm.id} />
      <LeadFormDialog open={leadOpen} onOpenChange={setLeadOpen} prefill={{ firmId: firm.id }} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${firm.name}?`}
        description="Its leads and their history are deleted too. Contacts stay, without a firm. Suppressions (do-not-contact) are kept."
        confirmLabel="Delete firm"
        confirmPhrase="DELETE"
        destructive
        loading={del.isPending}
        onConfirm={async () => {
          try {
            await del.mutateAsync(firm.id)
            toast.success('Firm deleted')
            navigate('/platform/growth/firms')
          } catch (err) {
            toast.error('Could not delete', { description: errorMessage(err) })
          }
        }}
      />
    </div>
  )
}
