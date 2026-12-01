import * as React from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { format } from 'date-fns'
import { Building2, Plus, Search, ShieldAlert, UserRound } from 'lucide-react'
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
import { errorMessage } from '@/shared/lib/errors'
import type { GrowthContactRow } from '@/shared/types/growth.types'
import { isSuppressed, useContacts, useFirms, useLeads, useSuppressions } from '../hooks/use-growth'
import { CONFIDENCE_LABEL, FIRM_TYPE_LABEL, SIZE_LABEL, countryName, isOpenStage } from '../lib/constants'
import { ContactFormDialog, FirmFormDialog } from '../components/record-dialogs'
import { Segmented, StageBadge } from '../components/growth-ui'

type Tab = 'firms' | 'contacts'

export function FirmsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'firms'
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true })
  const firms = useFirms()
  const contacts = useContacts()
  const { data: leads = [] } = useLeads()
  const { data: suppressions = [] } = useSuppressions()
  const [search, setSearch] = React.useState('')
  const [country, setCountry] = React.useState('all')
  const [firmOpen, setFirmOpen] = React.useState(false)
  const [contactOpen, setContactOpen] = React.useState(false)
  const [editingContact, setEditingContact] = React.useState<GrowthContactRow | null>(null)

  const q = search.trim().toLowerCase()
  const openLeadByFirm = React.useMemo(() => new Map(leads.filter((l) => isOpenStage(l.stage)).map((l) => [l.firm_id, l])), [leads])
  const latestLeadByFirm = React.useMemo(() => {
    const m = new Map<string, (typeof leads)[number]>()
    for (const l of leads) if (!m.has(l.firm_id) || l.updated_at > m.get(l.firm_id)!.updated_at) m.set(l.firm_id, l)
    return m
  }, [leads])
  const contactCount = React.useMemo(() => {
    const m = new Map<string, number>()
    for (const c of contacts.data ?? []) if (c.firm_id) m.set(c.firm_id, (m.get(c.firm_id) ?? 0) + 1)
    return m
  }, [contacts.data])
  const countries = React.useMemo(() => [...new Set((firms.data ?? []).map((f) => f.country).filter(Boolean) as string[])].sort(), [firms.data])

  const firmRows = (firms.data ?? []).filter(
    (f) =>
      (country === 'all' || f.country === country) &&
      (!q || [f.name, f.city, f.domain, ...f.practice_areas].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))),
  )
  const contactRows = (contacts.data ?? []).filter(
    (c) => !q || [c.full_name, c.email, c.phone, c.job_title, c.firm?.name].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)),
  )

  const loading = tab === 'firms' ? firms.isLoading : contacts.isLoading
  const err = tab === 'firms' ? firms.error : contacts.error

  return (
    <div>
      <PageHeader
        title="Firms & Contacts"
        description="Research on prospective firms and the people in them. Verified facts only — assumptions go in notes."
        actions={
          <div className="flex flex-wrap gap-2">
            {tab === 'firms' ? (
              <>
                <ExportButton
                  filename="counsel-growth-firms"
                  disabled={!firmRows.length}
                  sheets={[{ name: 'Firms', rows: firmRows.map((f) => ({
                    Firm: f.name, Type: FIRM_TYPE_LABEL[f.firm_type], Website: f.website ?? '', Country: f.country ? countryName(f.country) : '', City: f.city ?? '',
                    Size: f.size_band ? SIZE_LABEL[f.size_band] : '', Lawyers: f.lawyer_count ?? '', 'Lawyers verified': f.lawyer_count_verified ? 'yes' : 'no',
                    'Practice areas': f.practice_areas.join('; '), 'Public email': f.public_email ?? '', 'Public phone': f.public_phone ?? '',
                    'Research source': f.research_source ?? '', Researched: f.researched_at ?? '', Confidence: f.research_confidence ?? '',
                  })) }]}
                />
                <Button onClick={() => setFirmOpen(true)}><Plus className="h-4 w-4" /> Add firm</Button>
              </>
            ) : (
              <>
                <ExportButton
                  filename="counsel-growth-contacts"
                  disabled={!contactRows.length}
                  sheets={[{ name: 'Contacts', rows: contactRows.map((c) => ({
                    Name: c.full_name, Firm: c.firm?.name ?? '', 'Job title': c.job_title ?? '', Email: c.email ?? '', 'Email verified': c.email_verified ? 'yes' : 'no',
                    Phone: c.phone ?? '', 'Decision-maker': c.is_decision_maker ? 'yes' : 'no', LinkedIn: c.linkedin_url ?? '',
                    'Do not contact': isSuppressed(c, suppressions) ? 'yes' : 'no', Source: c.source ?? '',
                  })) }]}
                />
                <Button onClick={() => { setEditingContact(null); setContactOpen(true) }}><Plus className="h-4 w-4" /> Add contact</Button>
              </>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented value={tab} onChange={setTab} options={[{ value: 'firms', label: 'Firms', count: firms.data?.length }, { value: 'contacts', label: 'Contacts', count: contacts.data?.length }]} />
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder={tab === 'firms' ? 'Search firm, city, practice area' : 'Search name, email, firm'} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {tab === 'firms' && countries.length > 1 && (
          <Select value={country} onValueChange={setCountry}>
            <SelectTrigger className="w-[calc(50%-0.25rem)] sm:w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All countries</SelectItem>
              {countries.map((c) => <SelectItem key={c} value={c}>{countryName(c)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {err ? (
        <Card className="p-6 text-sm text-destructive">Could not load: {errorMessage(err)}</Card>
      ) : loading ? (
        <Skeleton className="h-64" />
      ) : tab === 'firms' ? (
        firms.data?.length === 0 ? (
          <Card><EmptyState icon={Building2} title="No firms yet" description="Firms are added when you create or import a lead, or here directly while researching." /></Card>
        ) : (
          <>
          <Card className="md:hidden">
            <ul className="divide-y">
              {firmRows.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">No firms match.</li>}
              {firmRows.map((f) => {
                const lead = openLeadByFirm.get(f.id) ?? latestLeadByFirm.get(f.id)
                return (
                  <li key={f.id}>
                    <Link to={`/platform/growth/firms/${f.id}`} className="block px-4 py-3.5 active:bg-muted/50">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 font-medium leading-snug">{f.name}</p>
                        {lead && <StageBadge stage={lead.stage} />}
                      </div>
                      <p className="mt-0.5 truncate text-sm text-muted-foreground">
                        {[f.city, f.country && countryName(f.country), f.size_band && SIZE_LABEL[f.size_band]].filter(Boolean).join(' · ') || FIRM_TYPE_LABEL[f.firm_type]}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{contactCount.get(f.id) ?? 0} contact{(contactCount.get(f.id) ?? 0) === 1 ? '' : 's'}{f.public_phone ? ` · ${f.public_phone}` : ''}</p>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </Card>
          <Card className="hidden overflow-hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Firm</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead className="text-right">Contacts</TableHead>
                  <TableHead>Research</TableHead>
                  <TableHead>Lead</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {firmRows.length === 0 && <TableRow><TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">No firms match.</TableCell></TableRow>}
                {firmRows.map((f) => {
                  const lead = openLeadByFirm.get(f.id) ?? latestLeadByFirm.get(f.id)
                  return (
                    <TableRow key={f.id} className="cursor-pointer" onClick={() => navigate(`/platform/growth/firms/${f.id}`)}>
                      <TableCell>
                        <p className="font-medium">{f.name}</p>
                        <p className="text-xs text-muted-foreground">{f.domain ?? FIRM_TYPE_LABEL[f.firm_type]}</p>
                      </TableCell>
                      <TableCell className="text-sm">{[f.city, f.country && countryName(f.country)].filter(Boolean).join(', ') || '—'}</TableCell>
                      <TableCell className="text-sm">
                        {f.size_band ? SIZE_LABEL[f.size_band] : '—'}
                        {f.lawyer_count != null && <span className="block text-xs text-muted-foreground">{f.lawyer_count} lawyers{f.lawyer_count_verified ? ' · verified' : ' · unverified'}</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{contactCount.get(f.id) ?? 0}</TableCell>
                      <TableCell className="text-sm">
                        {f.research_confidence ? <Badge variant={f.research_confidence === 'high' ? 'success' : f.research_confidence === 'medium' ? 'secondary' : 'muted'}>{CONFIDENCE_LABEL[f.research_confidence]} confidence</Badge> : <span className="text-muted-foreground">Not rated</span>}
                        {f.researched_at && <span className="block text-xs text-muted-foreground">{format(new Date(f.researched_at), 'd MMM yyyy')}</span>}
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {lead ? <Link to={`/platform/growth/leads/${lead.id}`}><StageBadge stage={lead.stage} /></Link> : <span className="text-sm text-muted-foreground">No lead</span>}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </Card>
          </>
        )
      ) : contacts.data?.length === 0 ? (
        <Card><EmptyState icon={UserRound} title="No contacts yet" description="Decision-makers and other people at prospective firms." /></Card>
      ) : (
        <>
        <Card className="md:hidden">
          <ul className="divide-y">
            {contactRows.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">No contacts match.</li>}
            {contactRows.map((c) => (
              <li key={c.id}>
                <button type="button" className="block w-full px-4 py-3.5 text-left active:bg-muted/50" onClick={() => { setEditingContact(c); setContactOpen(true) }}>
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-medium leading-snug">{c.full_name}</p>
                    {isSuppressed(c, suppressions) ? <Badge variant="destructive">Do not contact</Badge> : c.is_decision_maker ? <Badge>Decision-maker</Badge> : null}
                  </div>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">{[c.job_title, c.firm?.name].filter(Boolean).join(' · ') || '—'}</p>
                  {(c.email || c.phone) && <p className="mt-0.5 truncate text-xs text-muted-foreground">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>}
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="hidden overflow-hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Firm</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {contactRows.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">No contacts match.</TableCell></TableRow>}
              {contactRows.map((c) => (
                <TableRow key={c.id} className="cursor-pointer" onClick={() => { setEditingContact(c); setContactOpen(true) }}>
                  <TableCell>
                    <p className="font-medium">{c.full_name}</p>
                    <p className="text-xs text-muted-foreground">{c.job_title ?? '—'}</p>
                  </TableCell>
                  <TableCell className="text-sm" onClick={(e) => e.stopPropagation()}>
                    {c.firm ? <Link className="hover:underline" to={`/platform/growth/firms/${c.firm.id}`}>{c.firm.name}</Link> : '—'}
                  </TableCell>
                  <TableCell className="text-sm">{c.email ?? '—'}{c.email_verified && <Badge variant="success" className="ml-1.5">verified</Badge>}</TableCell>
                  <TableCell className="text-sm">{c.phone ?? '—'}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {c.is_decision_maker && <Badge variant="default">Decision-maker</Badge>}
                      {isSuppressed(c, suppressions) && <Badge variant="destructive"><ShieldAlert className="mr-1 h-3 w-3" />Do not contact</Badge>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        </>
      )}

      <FirmFormDialog open={firmOpen} onOpenChange={setFirmOpen} onSaved={(id) => navigate(`/platform/growth/firms/${id}`)} />
      <ContactFormDialog open={contactOpen} onOpenChange={setContactOpen} contact={editingContact} />
    </div>
  )
}
