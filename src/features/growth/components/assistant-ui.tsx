import * as React from 'react'
import { Link } from 'react-router-dom'
import { Bot, CalendarPlus, Copy, FileText, ListChecks, Mail, Presentation, Sparkles } from 'lucide-react'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import { useAskAssistant, useAssistantStatus } from '../hooks/use-growth'
import type { AssistantResponse, AssistantTask } from '../services/growth.service'
import { TEMPLATE_KEYS } from '../pages/knowledge-base-page'

export const PROVIDER_LABEL: Record<string, string> = {
  rule_based: 'Rule-based',
  groq: 'Groq',
  gemini: 'Gemini',
  ollama: 'Ollama',
}

/** Which engine answers right now — shown wherever the assistant is used. */
export function AssistantStatusPill({ className }: { className?: string }) {
  const { data, isLoading, error } = useAssistantStatus()
  if (isLoading) return <Skeleton className={cn('h-6 w-40', className)} />
  if (error || !data) {
    return <Badge variant="destructive" className={className} title={errorMessage(error)}>Assistant unavailable</Badge>
  }
  const ai = data.provider !== 'rule_based' && data.ai_ready
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs', className)} title={data.reason ?? undefined}>
      <span className={cn('h-2 w-2 rounded-full', ai ? 'bg-success' : data.provider === 'rule_based' ? 'bg-primary' : 'bg-warning')} />
      {ai
        ? `${PROVIDER_LABEL[data.provider]} AI · ${data.model} · ${data.ai_calls_today}/${data.daily_limit} today`
        : data.provider === 'rule_based'
          ? 'Rule-based · approved knowledge only'
          : `${PROVIDER_LABEL[data.provider]} not ready — using rule-based (${data.reason})`}
    </span>
  )
}

export function AssistantAnswer({ result, onUseAsEmail }: { result: AssistantResponse; onUseAsEmail?: (r: AssistantResponse) => void }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText((result.subject ? `Subject: ${result.subject}\n\n` : '') + result.text)
      toast.success('Copied')
    } catch {
      toast.error('Could not copy')
    }
  }
  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Badge variant={result.provider === 'rule_based' ? 'secondary' : 'default'}>{PROVIDER_LABEL[result.provider]}</Badge>
        {result.status === 'fallback' && <Badge variant="warning">AI fallback</Badge>}
        {result.status === 'no_answer' && <Badge variant="muted">Not in the knowledge base</Badge>}
        {result.status === 'error' && <Badge variant="destructive">Error</Badge>}
        <span className="text-muted-foreground">{(result.latency_ms / 1000).toFixed(1)}s</span>
      </div>
      {result.subject && <p className="text-sm"><span className="text-muted-foreground">Subject:</span> <b>{result.subject}</b></p>}
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{result.text}</p>
      {result.note && <p className="text-xs text-muted-foreground">Note: {result.note}</p>}
      {result.sources.length > 0 && (
        <p className="text-xs text-muted-foreground">
          From: {result.sources.map((s, i) => (
            <React.Fragment key={s.id}>
              {i > 0 && ', '}
              <Link to="/platform/growth/knowledge" className="underline-offset-2 hover:underline">{s.title}</Link>
            </React.Fragment>
          ))}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={copy}><Copy className="h-4 w-4" /> Copy</Button>
        {onUseAsEmail && result.task === 'draft' && result.status !== 'no_answer' && (
          <Button size="sm" onClick={() => onUseAsEmail(result)}><CalendarPlus className="h-4 w-4" /> Schedule this email</Button>
        )}
      </div>
    </div>
  )
}

const LEAD_TASKS: { task: AssistantTask; label: string; icon: typeof Mail }[] = [
  { task: 'next_action', label: 'Next steps', icon: ListChecks },
  { task: 'draft', label: 'Draft email', icon: Mail },
  { task: 'summary', label: 'Summary', icon: FileText },
  { task: 'demo_prep', label: 'Demo prep', icon: Presentation },
]

/** On a lead: next steps, a drafted email from an approved template, a summary, demo prep. */
export function LeadAssistantCard({ leadId, onUseAsEmail }: { leadId: string; onUseAsEmail: (r: AssistantResponse) => void }) {
  const ask = useAskAssistant()
  const [result, setResult] = React.useState<AssistantResponse | null>(null)
  const [templateKey, setTemplateKey] = React.useState('auto')
  const run = async (task: AssistantTask) => {
    try {
      setResult(await ask.mutateAsync({ task, lead_id: leadId, template_key: task === 'draft' && templateKey !== 'auto' ? templateKey : undefined }))
    } catch (err) {
      toast.error('The assistant could not answer', { description: errorMessage(err) })
    }
  }
  return (
    <Card>
      <CardHeader className="space-y-2 pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Sparkles className="h-4 w-4 text-primary" /> Sales assistant</CardTitle>
        <AssistantStatusPill />
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {LEAD_TASKS.map((t) => (
            <Button key={t.task} size="sm" variant="outline" disabled={ask.isPending} onClick={() => run(t.task)}>
              <t.icon className="h-4 w-4" /> {t.label}
            </Button>
          ))}
        </div>
        <Select value={templateKey} onValueChange={setTemplateKey}>
          <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Email: pick the right template for this stage</SelectItem>
            {TEMPLATE_KEYS.map((t) => <SelectItem key={t.key} value={t.key}>Email: {t.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {ask.isPending && <Skeleton className="h-28" />}
        {result && !ask.isPending && <AssistantAnswer result={result} onUseAsEmail={onUseAsEmail} />}
        {!result && !ask.isPending && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Bot className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Drafts only — nothing is sent unless you schedule it.</p>
        )}
      </CardContent>
    </Card>
  )
}
