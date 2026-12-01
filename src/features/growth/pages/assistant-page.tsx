import * as React from 'react'
import { Link } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { MessageCircleQuestion, Send, ShieldQuestion } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { useAgentRuns, useAskAssistant, useLeads, usePlatformPeople } from '../hooks/use-growth'
import type { AssistantResponse } from '../services/growth.service'
import { AssistantAnswer, AssistantStatusPill, LeadAssistantCard, PROVIDER_LABEL } from '../components/assistant-ui'
import { Segmented, personName } from '../components/growth-ui'
import { isOpenStage } from '../lib/constants'

const SUGGESTIONS = [
  'How much is the Professional plan per month?',
  'Is there a free trial, and do they need a card?',
  'Can it remind the team about court dates?',
  'Which plan includes payroll?',
]
const OBJECTIONS = ['We are not considering software right now', 'It is too expensive', 'We already use another system', 'Is our data safe?']
const TASK_LABEL: Record<string, string> = {
  answer: 'Question', objection: 'Objection', draft: 'Email draft', summary: 'Summary', next_action: 'Next steps', demo_prep: 'Demo prep', status: 'Status',
}

export function AssistantPage() {
  const ask = useAskAssistant()
  const { data: leads = [] } = useLeads()
  const { data: runs = [], isLoading: runsLoading } = useAgentRuns()
  const { data: people = [] } = usePlatformPeople()
  const [mode, setMode] = React.useState<'answer' | 'objection'>('answer')
  const [question, setQuestion] = React.useState('')
  const [result, setResult] = React.useState<AssistantResponse | null>(null)
  const [leadId, setLeadId] = React.useState<string>('')
  const byId = new Map(people.map((p) => [p.id, p]))
  const openLeads = leads.filter((l) => isOpenStage(l.stage)).sort((a, b) => (a.firm?.name ?? '').localeCompare(b.firm?.name ?? ''))

  const submit = async (q = question) => {
    if (!q.trim()) return toast.error(mode === 'answer' ? 'Type a question' : 'Type what the prospect said')
    setQuestion(q)
    try {
      setResult(await ask.mutateAsync({ task: mode, question: q }))
    } catch (err) {
      toast.error('The assistant could not answer', { description: errorMessage(err) })
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="AI Sales Assistant" description="Answers from the approved Knowledge Base only. It drafts; you decide what is sent." actions={<AssistantStatusPill />} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="space-y-3 pb-3">
              <Segmented
                value={mode}
                onChange={(m) => { setMode(m); setResult(null) }}
                options={[
                  { value: 'answer', label: 'Product question' },
                  { value: 'objection', label: 'Handle an objection' },
                ]}
              />
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea
                rows={3}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit() }}
                placeholder={mode === 'answer' ? 'e.g. Which plan includes payroll?' : 'e.g. "We already use another system"'}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(mode === 'answer' ? SUGGESTIONS : OBJECTIONS).map((s) => (
                    <button key={s} type="button" className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground" onClick={() => void submit(s)}>
                      {s}
                    </button>
                  ))}
                </div>
                <Button onClick={() => void submit()} loading={ask.isPending}><Send className="h-4 w-4" /> Ask</Button>
              </div>
              {ask.isPending && <Skeleton className="h-28" />}
              {result && !ask.isPending && <AssistantAnswer result={result} />}
              {!result && !ask.isPending && (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  {mode === 'answer' ? <MessageCircleQuestion className="mt-0.5 h-3.5 w-3.5" /> : <ShieldQuestion className="mt-0.5 h-3.5 w-3.5" />}
                  If the Knowledge Base does not cover it, the assistant says so instead of guessing. <Link to="/platform/growth/knowledge" className="underline-offset-2 hover:underline">Open the Knowledge Base</Link>
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Recent assistant activity</CardTitle></CardHeader>
            <CardContent>
              {runsLoading ? (
                <Skeleton className="h-24" />
              ) : runs.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">Nothing yet.</p>
              ) : (
                <ul className="divide-y">
                  {runs.slice(0, 15).map((r) => {
                    const lead = r.lead_id ? leads.find((l) => l.id === r.lead_id) : undefined
                    return (
                      <li key={r.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <p>
                            <span className="font-medium">{TASK_LABEL[r.task] ?? r.task}</span>
                            {lead && <> · <Link className="hover:text-primary" to={`/platform/growth/leads/${lead.id}`}>{lead.firm?.name}</Link></>}
                            {r.input && r.task !== 'draft' && <span className="text-muted-foreground"> · "{r.input.slice(0, 80)}"</span>}
                          </p>
                          {r.error && <p className="truncate text-xs text-muted-foreground">{r.error}</p>}
                        </div>
                        <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground">
                          <span className="flex gap-1">
                            <Badge variant={r.provider === 'rule_based' ? 'secondary' : 'default'}>{PROVIDER_LABEL[r.provider] ?? r.provider}</Badge>
                            {r.status !== 'ok' && <Badge variant={r.status === 'error' ? 'destructive' : r.status === 'fallback' ? 'warning' : 'muted'}>{r.status.replace('_', ' ')}</Badge>}
                          </span>
                          {formatDistanceToNow(new Date(r.created_at), { addSuffix: true })} · {personName(r.user_id ? byId.get(r.user_id) : null)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-3">
          <Select value={leadId} onValueChange={setLeadId}>
            <SelectTrigger><SelectValue placeholder="Work on a lead…" /></SelectTrigger>
            <SelectContent className="max-h-80">
              {openLeads.map((l) => <SelectItem key={l.id} value={l.id}>{l.firm?.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {leadId ? (
            <>
              <LeadAssistantCard
                key={leadId}
                leadId={leadId}
                onUseAsEmail={() => toast.message('Open the lead to schedule this email', { action: { label: 'Open lead', onClick: () => window.location.assign(`/platform/growth/leads/${leadId}`) } })}
              />
              <Button asChild variant="link" className="px-0"><Link to={`/platform/growth/leads/${leadId}`}>Open this lead</Link></Button>
            </>
          ) : (
            <Card className="p-5 text-sm text-muted-foreground">Pick a lead to get next steps, a drafted email from an approved template, a summary or demo prep.</Card>
          )}
        </div>
      </div>
    </div>
  )
}
