import { Link, useNavigate } from 'react-router-dom'
import { format } from 'date-fns'
import { Megaphone, Plus } from 'lucide-react'
import { PageHeader } from '@/shared/components/page-header'
import { EmptyState } from '@/shared/components/empty-state'
import { Badge, type BadgeProps } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Card } from '@/shared/components/ui/card'
import { Skeleton } from '@/shared/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { toast } from '@/shared/components/ui/sonner'
import { errorMessage } from '@/shared/lib/errors'
import type { CampaignStatus } from '@/shared/types/growth.types'
import { useCampaigns, useSaveCampaign } from '../hooks/use-growth'

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; variant: BadgeProps['variant'] }> = {
  draft: { label: 'Draft', variant: 'muted' },
  approved: { label: 'Approved · not sent', variant: 'warning' },
  running: { label: 'Sending', variant: 'default' },
  completed: { label: 'Sent', variant: 'success' },
  cancelled: { label: 'Stopped', variant: 'secondary' },
}

export function CampaignsPage() {
  const navigate = useNavigate()
  const { data = [], isLoading, error } = useCampaigns()
  const save = useSaveCampaign()
  const create = async () => {
    try {
      const id = await save.mutateAsync({ input: { name: `Campaign ${format(new Date(), 'd MMM yyyy')}`, filters: { recent_days: 14 } } })
      navigate(`/platform/growth/campaigns/${id}`)
    } catch (err) {
      toast.error('Could not create the campaign', { description: errorMessage(err) })
    }
  }
  return (
    <div>
      <PageHeader
        title="Campaigns"
        description="Email a chosen group of leads. Every campaign is approved by an administrator before anything is sent."
        actions={<Button onClick={create} loading={save.isPending}><Plus className="h-4 w-4" /> New campaign</Button>}
      />
      {error ? (
        <Card className="p-6 text-sm text-destructive">Could not load campaigns: {errorMessage(error)}</Card>
      ) : isLoading ? (
        <Skeleton className="h-48" />
      ) : data.length === 0 ? (
        <Card><EmptyState icon={Megaphone} title="No campaigns yet" description="Pick an audience, write or choose an approved email, get it approved, then launch." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Launched</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((c) => (
                <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/platform/growth/campaigns/${c.id}`)}>
                  <TableCell className="font-medium"><Link to={`/platform/growth/campaigns/${c.id}`}>{c.name}</Link></TableCell>
                  <TableCell><Badge variant={CAMPAIGN_STATUS[c.status].variant}>{CAMPAIGN_STATUS[c.status].label}</Badge></TableCell>
                  <TableCell className="max-w-xs truncate text-sm text-muted-foreground">{c.email_subject || '—'}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{c.launched_at ? format(new Date(c.launched_at), 'd MMM yyyy, HH:mm') : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  )
}
