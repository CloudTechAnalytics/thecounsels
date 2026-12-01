import * as React from 'react'
import { format } from 'date-fns'
import { Phone } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import type { CallOutcome } from '@/shared/types/growth.types'
import { useLogCall } from '../hooks/use-growth'
import { Field } from './growth-ui'

export const CALL_OUTCOMES: { value: CallOutcome; label: string; help: string; tone?: 'good' | 'bad' }[] = [
  { value: 'spoke', label: 'Spoke to them', help: 'Follow-up email tomorrow', tone: 'good' },
  { value: 'wants_demo', label: 'Wants a demo', help: 'Creates a demo request', tone: 'good' },
  { value: 'callback', label: 'Call back later', help: 'You choose when' },
  { value: 'no_answer', label: 'No answer', help: 'Try again in 2 days' },
  { value: 'wrong_number', label: 'Wrong number', help: 'Reminder to find the right one' },
  { value: 'not_interested', label: 'Not interested', help: 'Marks the lead lost', tone: 'bad' },
  { value: 'do_not_call', label: 'Asked not to be called', help: 'Never contacted again', tone: 'bad' },
]

/** The phone number as something a phone can dial. */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

export function LogCallDialog({
  open,
  onOpenChange,
  leadId,
  firmName,
  phone,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  leadId: string
  firmName: string
  phone: string | null
}) {
  const log = useLogCall()
  const [outcome, setOutcome] = React.useState<CallOutcome | null>(null)
  const [notes, setNotes] = React.useState('')
  const [callback, setCallback] = React.useState('')
  React.useEffect(() => {
    if (open) {
      setOutcome(null)
      setNotes('')
      const t = new Date()
      t.setDate(t.getDate() + 1)
      t.setHours(10, 0, 0, 0)
      setCallback(format(t, "yyyy-MM-dd'T'HH:mm"))
    }
  }, [open])

  const save = async () => {
    if (!outcome) return toast.error('How did the call go?')
    try {
      const r = await log.mutateAsync({ leadId, outcome, notes: notes.trim(), callbackAt: outcome === 'callback' ? new Date(callback).toISOString() : null })
      toast.success('Call logged', { description: r.next ?? undefined })
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not log the call', { description: errorMessage(err) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Log a call · {firmName}</DialogTitle>
          <DialogDescription>
            {phone ? (
              <a href={telHref(phone)} className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"><Phone className="h-4 w-4" /> {phone}</a>
            ) : (
              'No phone number on this lead.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {CALL_OUTCOMES.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setOutcome(o.value)}
              className={cn(
                'rounded-lg border p-2.5 text-left transition-colors',
                outcome === o.value ? 'border-primary bg-primary/10' : 'hover:border-primary/40',
                o.tone === 'bad' && outcome === o.value && 'border-destructive bg-destructive/10',
              )}
            >
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="block text-xs text-muted-foreground">{o.help}</span>
            </button>
          ))}
        </div>
        {outcome === 'callback' && (
          <Field label="Call back on"><Input type="datetime-local" value={callback} onChange={(e) => setCallback(e.target.value)} /></Field>
        )}
        <Field label={outcome === 'wants_demo' ? 'Notes (good days / times for the demo)' : 'Notes'}>
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Who you spoke to, what they said…" />
        </Field>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} loading={log.isPending} disabled={!outcome}>Log call</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
