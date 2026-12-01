import * as React from 'react'
import { Link } from 'react-router-dom'
import { ListOrdered } from 'lucide-react'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import { useEnroll, useEnrollments, useSequences, useStopEnrollment } from '../hooks/use-growth'

/** On the lead page: which sequence it is on (with Stop), or add it to one. */
export function LeadSequenceCard({ leadId, closed }: { leadId: string; closed: boolean }) {
  const { data: enrollments = [] } = useEnrollments({ leadId })
  const { data: sequences = [] } = useSequences()
  const enroll = useEnroll()
  const stop = useStopEnrollment()
  const [pick, setPick] = React.useState('')
  const active = enrollments.find((e) => e.status === 'active')
  const past = enrollments.filter((e) => e.status !== 'active').slice(0, 3)
  const on = sequences.filter((s) => s.active)

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><ListOrdered className="h-4 w-4 text-primary" /> Sequence</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {active ? (
          <div className="flex items-center justify-between gap-2">
            <span>On <b>{active.sequence?.name}</b> <Badge className="ml-1">running</Badge></span>
            <Button size="sm" variant="ghost" loading={stop.isPending} onClick={async () => {
              try { await stop.mutateAsync(active.id); toast.success('Sequence stopped; its remaining steps were cancelled') } catch (err) { toast.error('Could not stop', { description: errorMessage(err) }) }
            }}>Stop</Button>
          </div>
        ) : closed ? (
          <p className="text-muted-foreground">Closed leads cannot be added to a sequence.</p>
        ) : on.length === 0 ? (
          <p className="text-muted-foreground">No sequence is switched on. <Link className="text-primary hover:underline" to="/platform/growth/sequences">Set one up</Link></p>
        ) : (
          <div className="flex gap-2">
            <Select value={pick} onValueChange={setPick}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Choose a sequence" /></SelectTrigger>
              <SelectContent>{on.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="sm" disabled={!pick} loading={enroll.isPending} onClick={async () => {
              try {
                const r = await enroll.mutateAsync({ sequenceId: pick, leadIds: [leadId] })
                if (r.enrolled) toast.success('Added — its steps are now in Follow-ups')
                else toast.error('Not added', { description: r.skipped[0]?.reason })
              } catch (err) { toast.error('Could not add', { description: errorMessage(err) }) }
            }}>Add</Button>
          </div>
        )}
        {past.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {past.map((e) => <li key={e.id}>{e.sequence?.name}: {e.status}{e.stop_reason ? ` (${e.stop_reason})` : ''}</li>)}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
