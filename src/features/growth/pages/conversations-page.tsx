import * as React from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, formatDistanceToNow } from 'date-fns'
import { CheckCircle2, MessagesSquare, RotateCcw, Trash2 } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { Badge, type BadgeProps } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import type { WebchatSessionRow } from '@/shared/types/growth.types'
import { useDeleteWebchat, useGrowthCanAdmin, useSetWebchatStatus, useWebchatConfig, useWebchatMessages, useWebchats } from '../hooks/use-growth'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { Segmented } from '../components/growth-ui'

const STATUS: Record<WebchatSessionRow['status'], { label: string; variant: BadgeProps['variant'] }> = {
  handoff: { label: 'Needs a reply', variant: 'warning' },
  lead_captured: { label: 'Left details', variant: 'default' },
  open: { label: 'Anonymous', variant: 'muted' },
  closed: { label: 'Closed', variant: 'secondary' },
}
type Filter = 'attention' | 'open' | 'closed' | 'all'

export function ConversationsPage() {
  const { userId } = useAuth()
  const [params, setParams] = useSearchParams()
  const { data: chats = [], isLoading, error } = useWebchats()
  const { data: config } = useWebchatConfig()
  const setStatus = useSetWebchatStatus()
  const del = useDeleteWebchat()
  const { data: canAdmin } = useGrowthCanAdmin()
  const [deleting, setDeleting] = React.useState(false)
  const [filter, setFilter] = React.useState<Filter>('attention')
  const selected = params.get('chat')
  const { data: messages = [], isLoading: loadingMsgs } = useWebchatMessages(selected ?? undefined)

  const groups: Record<Filter, typeof chats> = {
    attention: chats.filter((c) => c.status === 'handoff' || c.status === 'lead_captured'),
    open: chats.filter((c) => c.status === 'open'),
    closed: chats.filter((c) => c.status === 'closed'),
    all: chats,
  }
  const rows = groups[filter]
  const current = chats.find((c) => c.id === selected)

  const change = async (status: WebchatSessionRow['status'], msg: string) => {
    if (!current) return
    try {
      await setStatus.mutateAsync({ id: current.id, status, userId })
      toast.success(msg)
    } catch (err) {
      toast.error('Could not update', { description: errorMessage(err) })
    }
  }

  return (
    <div>
      <PageHeader
        title="Conversations"
        description="Chats from the website. Visitors who leave their details become leads with a follow-up; anonymous chats are deleted after 90 days."
        actions={
          config && (
            <Badge variant={config.enabled ? 'success' : 'muted'}>
              Website chat {config.enabled ? 'on' : 'off'}
            </Badge>
          )
        }
      />
      {config && !config.enabled && (
        <Link to="/platform/growth/settings" className="mb-4 block rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm hover:bg-muted/50">
          The website chat is switched off. Turn it on in <b>Growth Settings → Website chat</b>.
        </Link>
      )}
      <div className="mb-4">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'attention', label: 'Needs a reply', count: groups.attention.length },
            { value: 'open', label: 'Anonymous', count: groups.open.length },
            { value: 'closed', label: 'Closed' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      {error ? (
        <Card className="p-6 text-sm text-destructive">Could not load chats: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <Skeleton className="h-80" />
      ) : chats.length === 0 ? (
        <Card><EmptyState icon={MessagesSquare} title="No chats yet" description="When visitors use the chat on thecounsels.org, their conversations appear here." /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <Card className="max-h-[70vh] overflow-y-auto">
            <ul className="divide-y">
              {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing here.</li>}
              {rows.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setParams({ chat: c.id }, { replace: true })}
                    className={cn('w-full px-4 py-3 text-left transition-colors hover:bg-muted/40', selected === c.id && 'bg-primary/5')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{c.lead?.firm?.name ?? 'Anonymous visitor'}</span>
                      <Badge variant={STATUS[c.status].variant}>{STATUS[c.status].label}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {c.message_count} message{c.message_count === 1 ? '' : 's'} · {c.first_page ?? '—'} · {formatDistanceToNow(new Date(c.last_message_at), { addSuffix: true })}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="flex max-h-[70vh] flex-col">
            {!current ? (
              <p className="m-auto p-10 text-sm text-muted-foreground">Choose a chat to read it.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                  <div className="text-sm">
                    <p className="font-medium">{current.lead?.firm?.name ?? 'Anonymous visitor'}</p>
                    <p className="text-xs text-muted-foreground">
                      Started {format(new Date(current.created_at), 'd MMM yyyy, HH:mm')} on {current.first_page ?? '—'}
                      {current.referrer ? ` · came from ${current.referrer.slice(0, 60)}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {current.lead && <Button asChild size="sm" variant="outline"><Link to={`/platform/growth/leads/${current.lead.id}`}>Open lead</Link></Button>}
                    {current.status === 'closed' ? (
                      <Button size="sm" variant="ghost" onClick={() => change(current.lead_id ? 'lead_captured' : 'open', 'Reopened')}><RotateCcw className="h-4 w-4" /> Reopen</Button>
                    ) : (
                      <Button size="sm" onClick={() => change('closed', 'Marked as handled')}><CheckCircle2 className="h-4 w-4" /> Mark handled</Button>
                    )}
                    {canAdmin && (
                      <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Delete conversation" title="Delete conversation" onClick={() => setDeleting(true)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
                  {loadingMsgs && <Skeleton className="h-32" />}
                  {messages.map((m) =>
                    m.role === 'system' ? (
                      <p key={m.id} className="text-center text-xs text-muted-foreground">— {m.body} —</p>
                    ) : (
                      <div key={m.id} className={cn('flex', m.role === 'visitor' ? 'justify-start' : 'justify-end')}>
                        <div className={cn('max-w-[80%] rounded-2xl px-3.5 py-2 text-sm', m.role === 'visitor' ? 'rounded-bl-sm bg-muted' : 'rounded-br-sm bg-primary/10')}>
                          <p className="whitespace-pre-wrap">{m.body}</p>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {m.role === 'visitor' ? 'Visitor' : 'Assistant'} · {format(new Date(m.created_at), 'HH:mm')}
                          </p>
                        </div>
                      </div>
                    ),
                  )}
                </div>
                <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">
                  Reply to the visitor by email or WhatsApp from their lead. The website chat does not send staff messages back to the visitor.
                </p>
              </>
            )}
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this conversation?"
        description={current?.lead_id
          ? 'The chat and its messages are deleted. The lead stays, and so does the copy of the chat on its history.'
          : 'The chat and its messages are deleted permanently.'}
        confirmLabel="Delete"
        destructive
        loading={del.isPending}
        onConfirm={async () => {
          if (!current) return
          try {
            await del.mutateAsync(current.id)
            setDeleting(false)
            setParams({}, { replace: true })
            toast.success('Conversation deleted')
          } catch (err) {
            toast.error('Could not delete', { description: errorMessage(err) })
          }
        }}
      />
    </div>
  )
}
