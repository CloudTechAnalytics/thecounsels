import * as React from 'react'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Textarea } from '@/shared/components/ui/textarea'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { useAuth } from '@/features/auth/context/auth-provider'
import { useCreateLead } from '../hooks/use-growth'
import { Field } from './growth-ui'
import { toInternational } from '../lib/phone'

/**
 * Quickly put a person on the call list (e.g. your own number to test the
 * flow, or someone you just met). Creates a small lead with that contact.
 */
export function AddCallDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: (name: string) => void }) {
  const { userId } = useAuth()
  const create = useCreateLead()
  const [f, setF] = React.useState({ name: '', phone: '', firm: '', notes: '', test: true })
  React.useEffect(() => {
    if (open) setF({ name: '', phone: '', firm: '', notes: '', test: true })
  }, [open])

  const submit = async () => {
    if (!f.name.trim()) return toast.error('Add their name')
    const phone = toInternational(f.phone)
    if (!phone) return toast.error('Enter the number with the country code (e.g. +234…), or a Nigerian number starting with 0')
    try {
      await create.mutateAsync({
        firm: { name: f.firm.trim() || `${f.name.trim()}${f.test ? ' (test)' : ''}`, country: phone.startsWith('+234') ? 'NG' : null },
        contact: { full_name: f.name.trim(), phone, is_decision_maker: false },
        lead: {
          stage: 'new',
          source: 'phone',
          owner_id: userId,
          tags: f.test ? ['test'] : [],
          research_notes: f.notes.trim() || (f.test ? 'Added to test calling. Delete or mark Disqualified when done.' : null),
        },
      })
      toast.success(`${f.name.trim()} is on the call list`)
      onAdded(f.name.trim())
      onOpenChange(false)
    } catch (err) {
      toast.error('Could not add', { description: errorMessage(err) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add to call list</DialogTitle>
          <DialogDescription>Put someone on the list straight away, for example your own number to try the calling flow.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Name *"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
          <Field label="Phone number *" hint="e.g. +234 803 123 4567 or 0803 123 4567"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Firm (optional)"><Input value={f.firm} onChange={(e) => setF({ ...f, firm: e.target.value })} /></Field>
          <Field label="Notes (optional)"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={f.test} onChange={(e) => setF({ ...f, test: e.target.checked })} />
            This is a test (tagged "test" so it is easy to find and remove)
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={create.isPending}>Add</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
