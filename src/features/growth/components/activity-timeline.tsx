import * as React from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  FileUp,
  Linkedin,
  Link2,
  Mail,
  MessageCircle,
  NotebookPen,
  Phone,
  Plus,
  ShieldCheck,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { GrowthActivityRow, GrowthActivityType, GrowthManualActivityType, GrowthStage } from '@/shared/types/growth.types'
import { useLogActivity } from '../hooks/use-growth'
import { ACTIVITY_LABEL, LOST_REASON_LABEL, STAGE_META } from '../lib/constants'
import type { PlatformPerson } from '../types'
import { personName } from './growth-ui'

const ICON: Record<GrowthActivityType, LucideIcon> = {
  note: NotebookPen,
  call: Phone,
  email: Mail,
  linkedin: Linkedin,
  whatsapp: MessageCircle,
  meeting: Users,
  other: MessageCircle,
  created: Plus,
  stage_change: ArrowRight,
  assignment: UserRound,
  linked_signup: Link2,
  followup_done: CheckCircle2,
  imported: FileUp,
  do_not_contact: Ban,
  consent: ShieldCheck,
}

const MANUAL: GrowthManualActivityType[] = ['note', 'call', 'email', 'whatsapp', 'linkedin', 'meeting', 'other']

function describe(a: GrowthActivityRow, people: Map<string, PlatformPerson>): React.ReactNode {
  const m = (a.meta ?? {}) as Record<string, string | null>
  switch (a.type) {
    case 'stage_change':
      return (
        <>
          Moved from <b>{STAGE_META[m.from as GrowthStage]?.label ?? m.from}</b> to <b>{STAGE_META[m.to as GrowthStage]?.label ?? m.to}</b>
          {m.lost_reason ? ` · ${LOST_REASON_LABEL[m.lost_reason as keyof typeof LOST_REASON_LABEL] ?? m.lost_reason}` : ''}
        </>
      )
    case 'assignment':
      return (
        <>
          Owner: {personName(m.from ? people.get(m.from) : null)} → <b>{personName(m.to ? people.get(m.to) : null)}</b>
        </>
      )
    case 'created':
      return <>Lead created at <b>{STAGE_META[m.stage as GrowthStage]?.label ?? m.stage}</b></>
    case 'imported':
      return m.merged ? 'Matched during an import' : <>Imported at <b>{STAGE_META[m.stage as GrowthStage]?.label ?? m.stage}</b></>
    case 'linked_signup':
      return m.to ? 'Linked to the firm’s sign-up on The Counsel' : 'Sign-up link removed'
    default:
      return null
  }
}

export function ActivityTimeline({
  activities,
  loading,
  people,
}: {
  activities: GrowthActivityRow[]
  loading?: boolean
  people: PlatformPerson[]
}) {
  const byId = React.useMemo(() => new Map(people.map((p) => [p.id, p])), [people])
  if (loading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
  if (!activities.length) return <p className="py-6 text-center text-sm text-muted-foreground">No history yet.</p>
  return (
    <ol className="relative space-y-4 border-l pl-5">
      {activities.map((a) => {
        const Icon = ICON[a.type]
        const system = !MANUAL.includes(a.type as GrowthManualActivityType)
        const text = describe(a, byId)
        return (
          <li key={a.id} className="relative">
            <span className={`absolute -left-[31px] flex h-6 w-6 items-center justify-center rounded-full border bg-background ${system ? 'text-muted-foreground' : 'text-primary'}`}>
              <Icon className="h-3.5 w-3.5" />
            </span>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="text-sm font-medium">
                {ACTIVITY_LABEL[a.type]}
                {a.direction && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{a.direction === 'inbound' ? 'from them' : 'from us'}</span>}
              </p>
              <time className="text-xs text-muted-foreground" title={format(new Date(a.occurred_at), 'PPpp')}>
                {formatDistanceToNow(new Date(a.occurred_at), { addSuffix: true })}
              </time>
            </div>
            {text && <p className="text-sm text-muted-foreground">{text}</p>}
            {a.body && <p className="mt-0.5 whitespace-pre-wrap text-sm">{a.body}</p>}
            {a.actor_id && <p className="mt-0.5 text-xs text-muted-foreground">{personName(byId.get(a.actor_id))}</p>}
          </li>
        )
      })}
    </ol>
  )
}

/** Log a note or an interaction that happened outside the app (nothing is sent). */
export function ActivityComposer({ leadId, firmId, contactId }: { leadId: string; firmId: string | null; contactId: string | null }) {
  const { userId } = useAuth()
  const log = useLogActivity()
  const [type, setType] = React.useState<GrowthManualActivityType>('note')
  const [direction, setDirection] = React.useState<'outbound' | 'inbound'>('outbound')
  const [body, setBody] = React.useState('')
  const [when, setWhen] = React.useState('')

  const submit = async () => {
    if (!body.trim()) return toast.error('Write what happened')
    if (!userId) return
    try {
      await log.mutateAsync({
        lead_id: leadId,
        firm_id: firmId,
        contact_id: contactId,
        type,
        direction: type === 'note' ? null : direction,
        body: body.trim(),
        occurred_at: when ? new Date(when).toISOString() : undefined,
        actor_id: userId,
      })
      setBody('')
      setWhen('')
      toast.success(type === 'note' ? 'Note added' : 'Interaction logged')
    } catch (err) {
      toast.error('Could not save', { description: errorMessage(err) })
    }
  }

  return (
    <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
      <div className="flex flex-wrap gap-2">
        <Select value={type} onValueChange={(v) => setType(v as GrowthManualActivityType)}>
          <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
          <SelectContent>{MANUAL.map((t) => <SelectItem key={t} value={t}>{ACTIVITY_LABEL[t]}</SelectItem>)}</SelectContent>
        </Select>
        {type !== 'note' && (
          <Select value={direction} onValueChange={(v) => setDirection(v as 'outbound' | 'inbound')}>
            <SelectTrigger className="h-9 w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="outbound">From us</SelectItem>
              <SelectItem value="inbound">From them</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Input type="datetime-local" className="h-9 w-52" value={when} onChange={(e) => setWhen(e.target.value)} title="When (leave blank for now)" />
      </div>
      <Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder={type === 'note' ? 'Add a note…' : 'What was said or agreed?'} />
      <div className="flex justify-end">
        <Button size="sm" onClick={submit} loading={log.isPending}>{type === 'note' ? 'Add note' : 'Log interaction'}</Button>
      </div>
    </div>
  )
}
