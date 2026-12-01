import * as React from 'react'
import { Link } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { ExternalLink, Phone, PhoneCall, Plus, ScrollText, Search } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { Badge, type BadgeProps } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Input } from '@/shared/components/ui/input'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { CallListRow } from '@/shared/types/growth.types'
import { useCallList, useKnowledge, useLeadsWithoutPhone, useSetFirmPhone } from '../hooks/use-growth'
import { LogCallDialog, telHref } from '../components/log-call-dialog'
import { AddCallDialog } from '../components/add-call-dialog'
import { ScorePill, Segmented, StageBadge } from '../components/growth-ui'

const REASON_VARIANT = (r: string): BadgeProps['variant'] =>
  r.startsWith('Call overdue') ? 'destructive' : r.startsWith('Call due today') ? 'warning' : r.startsWith('Emailed') ? 'default' : 'muted'

const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)

function AddPhone({ firmId }: { firmId: string }) {
  const save = useSetFirmPhone()
  const [v, setV] = React.useState('')
  return (
    <form
      className="flex w-full gap-2 sm:w-auto"
      onSubmit={async (e) => {
        e.preventDefault()
        if (v.replace(/\D/g, '').length < 7) return toast.error('Enter the full number with the country code, e.g. +234…')
        try {
          await save.mutateAsync({ firmId, phone: v })
          toast.success('Number added — the firm is now on the call list')
        } catch (err) {
          toast.error('Could not save', { description: errorMessage(err) })
        }
      }}
    >
      <Input type="tel" className="h-10 flex-1 sm:h-9 sm:w-48 sm:flex-none" placeholder="+234…" value={v} onChange={(e) => setV(e.target.value)} />
      <Button size="sm" variant="outline" loading={save.isPending}>Add</Button>
    </form>
  )
}

export function CallsPage() {
  const [tab, setTab] = React.useState<'call' | 'phone'>('call')
  const calls = useCallList()
  const noPhone = useLeadsWithoutPhone()
  const { data: docs = [] } = useKnowledge()
  const [logging, setLogging] = React.useState<CallListRow | null>(null)
  const script = docs.find((d) => d.category === 'sales_script' && d.status !== 'archived' && /call/i.test(d.title))
  const urgent = (calls.data ?? []).filter((c) => c.priority <= 2).length
  const [adding, setAdding] = React.useState(false)
  const [q, setQ] = React.useState('')
  const term = q.trim().toLowerCase()
  const callRows = (calls.data ?? []).filter(
    (c) => !term || `${c.firm_name} ${c.contact_name ?? ''} ${c.city ?? ''} ${c.phone}`.toLowerCase().includes(term),
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calls"
        description="Who to ring today, best first. Calls are made from your own phone; log each one and the next step is set for you."
        actions={<Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add to call list</Button>}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'call', label: 'To call', count: urgent || undefined },
            { value: 'phone', label: 'Needs a phone number', count: noPhone.data?.length },
          ]}
        />
        {tab === 'call' && (
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Find a name, firm or number" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div>
          {tab === 'call' ? (
            calls.error ? (
              <Card className="p-6 text-sm text-destructive">Could not load: {errorMessage(calls.error)}</Card>
            ) : calls.isLoading ? (
              <Skeleton className="h-64" />
            ) : (calls.data ?? []).length === 0 ? (
              <Card>
                <EmptyState icon={PhoneCall} title="Nobody to call yet" description="Leads appear here once they have a phone number. Add numbers in the other tab." />
              </Card>
            ) : (
              <Card>
                <ul className="divide-y">
                  {callRows.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">Nobody matches "{q}".</li>}
                  {callRows.map((c) => (
                    <li key={c.lead_id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to={`/platform/growth/leads/${c.lead_id}`} className="font-medium hover:text-primary">{c.firm_name}</Link>
                          <StageBadge stage={c.stage} />
                          <ScorePill score={c.score} />
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {[c.contact_name && `${c.contact_name}${c.job_title ? ` (${c.job_title})` : ''}`, c.city].filter(Boolean).join(' · ') || 'No named contact'}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <Badge variant={REASON_VARIANT(c.reason)}>{c.reason}</Badge>
                          {c.last_call_at && <span>last called {formatDistanceToNow(new Date(c.last_call_at), { addSuffix: true })}</span>}
                          {c.last_email_at && <span>last emailed {formatDistanceToNow(new Date(c.last_email_at), { addSuffix: true })}</span>}
                        </p>
                      </div>
                      {/* Phones: one big thumb-sized Call button across the card, Log call beside it. */}
                      <div className="flex w-full items-center gap-2 sm:w-auto">
                        <Button asChild className="h-11 flex-1 sm:h-9 sm:flex-none"><a href={telHref(c.phone)}><Phone className="h-4 w-4" /> {c.phone}</a></Button>
                        <Button variant="outline" className="h-11 sm:h-9" onClick={() => setLogging(c)}>Log call</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          ) : noPhone.isLoading ? (
            <Skeleton className="h-64" />
          ) : (noPhone.data ?? []).length === 0 ? (
            <Card><EmptyState icon={Phone} title="Every open lead has a number" /></Card>
          ) : (
            <Card>
              <p className="border-b px-4 py-3 text-xs text-muted-foreground">
                Add the firm's office number from its own website or letterhead. Use the full number with the country code.
              </p>
              <ul className="divide-y">
                {noPhone.data!.map((r) => (
                  <li key={r.lead_id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <Link to={`/platform/growth/leads/${r.lead_id}`} className="font-medium hover:text-primary">{r.firm_name}</Link>
                      <p className="text-xs text-muted-foreground">
                        {[r.city, r.contact_name].filter(Boolean).join(' · ')}
                        {r.website && (
                          <a href={safeUrl(r.website)} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
                            website <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </p>
                    </div>
                    <AddPhone firmId={r.firm_id} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card className="h-fit lg:sticky lg:top-4">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><ScrollText className="h-4 w-4 text-primary" /> Call script</CardTitle>
            {script && script.status === 'draft' && <Badge variant="warning" className="w-fit">Draft — review it in the Knowledge Base</Badge>}
          </CardHeader>
          <CardContent>
            {script ? (
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{script.body}</p>
            ) : (
              <p className="text-sm text-muted-foreground">Add a "Call script" document to the Knowledge Base (category: Sales script) to see it here while you call.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <AddCallDialog open={adding} onOpenChange={setAdding} onAdded={(name) => { setTab('call'); setQ(name) }} />
      {logging && (
        <LogCallDialog open onOpenChange={(o) => !o && setLogging(null)} leadId={logging.lead_id} firmName={logging.firm_name} phone={logging.phone} />
      )}
    </div>
  )
}
