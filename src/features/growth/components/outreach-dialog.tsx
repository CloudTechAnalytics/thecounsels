import * as React from 'react'
import { ExternalLink, Linkedin, MessageCircle } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Textarea } from '@/shared/components/ui/textarea'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { useAskAssistant, useLogActivity } from '../hooks/use-growth'

export type OutreachChannel = 'whatsapp' | 'linkedin'

/** wa.me wants digits only, with the country code. Nigerian 080… numbers become 23480…. */
export function waNumber(phone: string | null | undefined): string | null {
  if (!phone) return null
  let d = phone.replace(/\D/g, '')
  if (d.startsWith('0') && d.length === 11) d = '234' + d.slice(1)
  return d.length >= 10 ? d : null
}

const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)

/**
 * Human-controlled LinkedIn / WhatsApp messages: draft (from the approved
 * template or by hand), then the person sends it from their own account —
 * the app only opens the chat/profile and logs that it was sent.
 */
export function OutreachDialog({
  open,
  onOpenChange,
  channel,
  leadId,
  firmId,
  contact,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  channel: OutreachChannel
  leadId: string
  firmId: string | null
  contact: { id: string; full_name: string; phone: string | null; linkedin_url?: string | null } | null
}) {
  const { userId } = useAuth()
  const ask = useAskAssistant()
  const log = useLogActivity()
  const [text, setText] = React.useState('')
  const first = contact?.full_name.split(/\s+/)[0] ?? 'there'

  React.useEffect(() => {
    if (!open) return
    setText(channel === 'whatsapp' ? `Hello ${first}, this is John from The Counsel. ` : '')
    if (channel === 'linkedin') {
      ask
        .mutateAsync({ task: 'draft', lead_id: leadId, template_key: 'linkedin_note' })
        .then((r) => setText(r.status === 'no_answer' ? `Hello ${first}, ` : r.text))
        .catch(() => setText(`Hello ${first}, `))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, channel, leadId])

  const wa = waNumber(contact?.phone)
  const target = channel === 'whatsapp' ? (wa ? `https://wa.me/${wa}?text=${encodeURIComponent(text)}` : null) : contact?.linkedin_url ? safeUrl(contact.linkedin_url) : null

  const openAndCopy = async () => {
    if (channel === 'linkedin') {
      try {
        await navigator.clipboard.writeText(text)
        toast.success('Message copied — paste it into LinkedIn')
      } catch {
        toast.message('Copy the message, then paste it into LinkedIn')
      }
    }
    if (target) window.open(target, '_blank', 'noopener,noreferrer')
  }

  const markSent = async () => {
    if (!userId || !text.trim()) return
    try {
      await log.mutateAsync({ lead_id: leadId, firm_id: firmId, contact_id: contact?.id ?? null, type: channel, direction: 'outbound', body: text.trim(), actor_id: userId })
      toast.success('Logged on the lead')
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not log it', { description: errorMessage(err) })
    }
  }

  const Icon = channel === 'whatsapp' ? MessageCircle : Linkedin
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Icon className="h-5 w-5 text-primary" /> {channel === 'whatsapp' ? 'WhatsApp' : 'LinkedIn'} message to {contact?.full_name ?? 'this contact'}</DialogTitle>
          <DialogDescription>
            You send it yourself from {channel === 'whatsapp' ? 'your WhatsApp Business app' : 'your LinkedIn account'}. Nothing is sent automatically.
          </DialogDescription>
        </DialogHeader>
        {ask.isPending ? <Skeleton className="h-32" /> : <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} />}
        {!target && (
          <p className="text-xs text-warning">
            {channel === 'whatsapp' ? 'No usable phone number on this contact. Add one with the country code.' : 'No LinkedIn profile URL on this contact. Add it to the contact first.'}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="outline" disabled={!target || !text.trim()} onClick={openAndCopy}>
            <ExternalLink className="h-4 w-4" /> {channel === 'whatsapp' ? 'Open in WhatsApp' : 'Copy & open profile'}
          </Button>
          <Button disabled={!text.trim()} loading={log.isPending} onClick={markSent}>I sent it — log it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
