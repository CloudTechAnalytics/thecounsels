import * as React from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { BookOpen, History, Plus, Search, Trash2 } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { Badge, type BadgeProps } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import type { KnowledgeCategory, KnowledgeDocumentRow, KnowledgeStatus, KnowledgeVersionRow } from '@/shared/types/growth.types'
import { useDeleteKnowledge, useGrowthCanAdmin, useKnowledge, useKnowledgeVersions, usePlatformPeople, useSaveKnowledge } from '../hooks/use-growth'
import { ChipsInput, Field, personName } from '../components/growth-ui'

export const KNOWLEDGE_CATEGORY_LABEL: Record<KnowledgeCategory, string> = {
  product_overview: 'Product overview',
  features: 'Features',
  plans_pricing: 'Plans & pricing',
  faq: 'FAQ',
  onboarding: 'Onboarding',
  limitations: 'Limitations',
  sales_script: 'Sales script',
  objection: 'Objection handling',
  template: 'Email / message template',
  demo: 'Demo guide',
  support: 'Support',
  other: 'Other',
}
const STATUS_META: Record<KnowledgeStatus, { label: string; variant: BadgeProps['variant'] }> = {
  published: { label: 'Published', variant: 'success' },
  draft: { label: 'Draft', variant: 'warning' },
  archived: { label: 'Archived', variant: 'muted' },
}
/** Assistant tasks that use a template, and when. */
export const TEMPLATE_KEYS: { key: string; label: string }[] = [
  { key: 'cold_first_touch', label: 'First email to a new prospect' },
  { key: 'followup_no_response', label: 'Follow-up when they have not replied' },
  { key: 'post_demo', label: 'After a demo' },
  { key: 'trial_checkin', label: 'Trial check-in' },
  { key: 'trial_ending', label: 'Trial ending soon' },
  { key: 'linkedin_note', label: 'LinkedIn message' },
]

function VersionList({ docId, onRestore }: { docId: string; onRestore: (v: KnowledgeVersionRow) => void }) {
  const { data = [], isLoading } = useKnowledgeVersions(docId)
  const { data: people = [] } = usePlatformPeople()
  const byId = new Map(people.map((p) => [p.id, p]))
  if (isLoading) return <Skeleton className="h-16" />
  if (!data.length) return <p className="text-xs text-muted-foreground">No earlier versions.</p>
  return (
    <ul className="max-h-48 divide-y overflow-y-auto rounded-md border text-sm">
      {data.map((v) => (
        <li key={v.id} className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="min-w-0">
            Version {v.version} · <span className="text-muted-foreground">{format(new Date(v.created_at), 'd MMM yyyy, HH:mm')} · {personName(v.edited_by ? byId.get(v.edited_by) : null)}</span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => onRestore(v)}>Restore</Button>
        </li>
      ))}
    </ul>
  )
}

function KnowledgeEditor({ open, onOpenChange, doc }: { open: boolean; onOpenChange: (o: boolean) => void; doc: KnowledgeDocumentRow | null }) {
  const save = useSaveKnowledge()
  const [f, setF] = React.useState({
    title: '',
    category: 'faq' as KnowledgeCategory,
    template_key: null as string | null,
    status: 'draft' as KnowledgeStatus,
    source: '',
    tags: [] as string[],
    body: '',
  })
  const [showVersions, setShowVersions] = React.useState(false)
  React.useEffect(() => {
    if (!open) return
    setShowVersions(false)
    setF(
      doc
        ? { title: doc.title, category: doc.category, template_key: doc.template_key, status: doc.status, source: doc.source ?? '', tags: doc.tags, body: doc.body }
        : { title: '', category: 'faq', template_key: null, status: 'draft', source: '', tags: [], body: '' },
    )
  }, [open, doc])

  const submit = async (status?: KnowledgeStatus) => {
    if (!f.title.trim()) return toast.error('Give it a title')
    if (!f.body.trim()) return toast.error('Write the content')
    if (f.category === 'template' && !f.template_key) return toast.error('Choose what this template is for')
    const next = status ?? f.status
    try {
      await save.mutateAsync({ id: doc?.id, input: { ...f, status: next, template_key: f.category === 'template' ? f.template_key : null } })
      toast.success(next === 'published' ? 'Published — the assistant will use it' : 'Saved')
      onOpenChange(false)
    } catch (err) {
      const msg = String(errorMessage(err))
      toast.error('Could not save', {
        description: msg.includes('knowledge_template_key') ? 'Another published template is already used for this. Archive that one first.' : msg,
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{doc ? 'Edit document' : 'New document'}</DialogTitle>
          <DialogDescription>
            The assistant only uses <b>published</b> documents and never goes beyond what they say. Write facts plainly; mark anything unconfirmed as a draft.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Category">
            <Select value={f.category} onValueChange={(v) => setF({ ...f, category: v as KnowledgeCategory })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(KNOWLEDGE_CATEGORY_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {f.category === 'template' ? (
            <Field label="Used for">
              <Select value={f.template_key ?? ''} onValueChange={(v) => setF({ ...f, template_key: v })}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{TEMPLATE_KEYS.map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          ) : (
            <Field label="Source" hint="Where these facts come from."><Input value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="Pricing page, product team…" /></Field>
          )}
          <Field
            label="Content"
            className="sm:col-span-2"
            hint={f.category === 'template' ? 'Start with "Subject: …" on the first line. Placeholders: {firm} {first_name} {trial_end} {pain}' : 'Separate topics with a blank line — the assistant quotes whole paragraphs.'}
          >
            <Textarea rows={16} className="font-mono text-[13px] leading-relaxed" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
          </Field>
          <Field label="Search words (tags)" className="sm:col-span-2"><ChipsInput value={f.tags} onChange={(v) => setF({ ...f, tags: v })} placeholder="e.g. price, trial" /></Field>
          {doc && (
            <div className="space-y-2 sm:col-span-2">
              <button type="button" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground" onClick={() => setShowVersions(!showVersions)}>
                <History className="h-4 w-4" /> Version {doc.version} · {showVersions ? 'hide' : 'show'} history
              </button>
              {showVersions && (
                <VersionList
                  docId={doc.id}
                  onRestore={(v) => {
                    setF({ ...f, title: v.title, category: v.category, body: v.body })
                    toast.message(`Version ${v.version} loaded — save to restore it`)
                  }}
                />
              )}
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as KnowledgeStatus })}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(STATUS_META).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            {f.status !== 'published' && <Button variant="outline" loading={save.isPending} onClick={() => submit('published')}>Save & publish</Button>}
            <Button loading={save.isPending} onClick={() => submit()}>Save</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function KnowledgeBasePage() {
  const { data: docs = [], isLoading, error } = useKnowledge()
  const { data: canAdmin } = useGrowthCanAdmin()
  const del = useDeleteKnowledge()
  const [q, setQ] = React.useState('')
  const [category, setCategory] = React.useState<KnowledgeCategory | 'all'>('all')
  const [status, setStatus] = React.useState<KnowledgeStatus | 'active'>('active')
  const [editing, setEditing] = React.useState<KnowledgeDocumentRow | null>(null)
  const [open, setOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState<KnowledgeDocumentRow | null>(null)

  const term = q.trim().toLowerCase()
  const rows = docs.filter(
    (d) =>
      (category === 'all' || d.category === category) &&
      (status === 'active' ? d.status !== 'archived' : d.status === status) &&
      (!term || `${d.title} ${d.body} ${d.tags.join(' ')}`.toLowerCase().includes(term)),
  )
  const drafts = docs.filter((d) => d.status === 'draft').length

  return (
    <div>
      <PageHeader
        title="Knowledge Base"
        description="Approved facts about The Counsel — the only thing the sales assistant is allowed to use."
        actions={<Button onClick={() => { setEditing(null); setOpen(true) }}><Plus className="h-4 w-4" /> New document</Button>}
      />
      {drafts > 0 && (
        <button
          type="button"
          onClick={() => setStatus('draft')}
          className="mb-4 w-full rounded-xl border border-warning/40 bg-warning/5 px-4 py-3 text-left text-sm hover:bg-warning/10"
        >
          <b>{drafts} draft{drafts === 1 ? '' : 's'}</b> waiting for your review. The assistant ignores drafts until you publish them.
        </button>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search documents" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={category} onValueChange={(v) => setCategory(v as KnowledgeCategory | 'all')}>
          <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {Object.entries(KNOWLEDGE_CATEGORY_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => setStatus(v as KnowledgeStatus | 'active')}>
          <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Published & drafts</SelectItem>
            <SelectItem value="published">Published</SelectItem>
            <SelectItem value="draft">Drafts</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <Card className="p-6 text-sm text-destructive">Could not load: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <Skeleton className="h-64" />
      ) : docs.length === 0 ? (
        <Card><EmptyState icon={BookOpen} title="No documents yet" description="Add your pricing, features and FAQs so the assistant has facts to work from." /></Card>
      ) : (
        <Card>
          <ul className="divide-y">
            {rows.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing matches.</li>}
            {rows.map((d) => (
              <li key={d.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setEditing(d); setOpen(true) }}>
                  <p className="font-medium">{d.title}</p>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{d.body.replace(/\s+/g, ' ').slice(0, 220)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {KNOWLEDGE_CATEGORY_LABEL[d.category]}
                    {d.template_key && ` · ${TEMPLATE_KEYS.find((t) => t.key === d.template_key)?.label ?? d.template_key}`}
                    {' · '}v{d.version} · updated {formatDistanceToNow(new Date(d.updated_at), { addSuffix: true })}
                    {d.source && ` · ${d.source}`}
                  </p>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <Badge variant={STATUS_META[d.status].variant} className={cn(d.status === 'draft' && 'font-semibold')}>{STATUS_META[d.status].label}</Badge>
                  {canAdmin && (
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Delete ${d.title}`} onClick={() => setDeleting(d)}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <KnowledgeEditor open={open} onOpenChange={setOpen} doc={editing} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.title}"?`}
        description="This removes the document and its history. Archiving keeps it but stops the assistant using it."
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await del.mutateAsync(deleting.id)
            toast.success('Deleted')
            setDeleting(null)
          } catch (err) {
            toast.error('Could not delete', { description: errorMessage(err) })
          }
        }}
      />
    </div>
  )
}
