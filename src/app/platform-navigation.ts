import {
  LayoutDashboard,
  Building2,
  UsersRound,
  CreditCard,
  Receipt,
  LineChart,
  BarChart3,
  LifeBuoy,
  ScrollText,
  Bug,
  Activity,
  Tags,
  ShieldCheck,
  Settings2,
  Gauge,
  KanbanSquare,
  Contact,
  CalendarClock,
  SlidersHorizontal,
  BookOpen,
  Sparkles,
  MessagesSquare,
  Presentation,
  Megaphone,
  PhoneCall,
  ListOrdered,
  FileBarChart,
  ClipboardList,
  type LucideIcon,
} from 'lucide-react'
import type { ComponentType } from 'react'
import { SupportNeedsReplyNavBadge } from '@/features/support/components/counsel-nav-badges'
import { GrowthFollowupsNavBadge, GrowthChatsNavBadge, TeamTasksNavBadge } from '@/features/growth/components/growth-nav-badge'

export interface PlatformNavItem {
  label: string
  to: string
  icon: LucideIcon
  end?: boolean
  /** Rendered after the label, e.g. a "needs a reply" count. */
  badge?: ComponentType
}

export interface PlatformNavSection {
  heading?: string
  items: PlatformNavItem[]
}

/** CloudTech Platform console navigation — SaaS administration only, never firm data. */
export const PLATFORM_NAVIGATION: PlatformNavSection[] = [
  {
    items: [{ label: 'Dashboard', to: '/platform', icon: LayoutDashboard, end: true }],
  },
  {
    heading: 'Tenancy',
    items: [
      { label: 'Organizations', to: '/platform/organizations', icon: Building2 },
      { label: 'Organization Users', to: '/platform/organization-users', icon: UsersRound },
      { label: 'Subscriptions', to: '/platform/subscriptions', icon: CreditCard },
    ],
  },
  {
    // Counsel Growth AI — CloudTech's own sales CRM for selling The Counsel.
    heading: 'Sales & Growth',
    items: [
      { label: 'Growth Overview', to: '/platform/growth', icon: Gauge, end: true },
      { label: 'Lead Pipeline', to: '/platform/growth/pipeline', icon: KanbanSquare },
      { label: 'Firms & Contacts', to: '/platform/growth/firms', icon: Contact },
      { label: 'Follow-ups', to: '/platform/growth/followups', icon: CalendarClock, badge: GrowthFollowupsNavBadge },
      { label: 'Calls', to: '/platform/growth/calls', icon: PhoneCall },
      { label: 'Sequences', to: '/platform/growth/sequences', icon: ListOrdered },
      { label: 'Campaigns', to: '/platform/growth/campaigns', icon: Megaphone },
      { label: 'Conversations', to: '/platform/growth/conversations', icon: MessagesSquare, badge: GrowthChatsNavBadge },
      { label: 'Demo Bookings', to: '/platform/growth/demos', icon: Presentation },
      { label: 'AI Sales Assistant', to: '/platform/growth/assistant', icon: Sparkles },
      { label: 'Knowledge Base', to: '/platform/growth/knowledge', icon: BookOpen },
      { label: 'Growth Reports', to: '/platform/growth/reports', icon: FileBarChart },
      { label: 'Growth Settings', to: '/platform/growth/settings', icon: SlidersHorizontal },
    ],
  },
  {
    heading: 'Revenue',
    items: [
      { label: 'Billing', to: '/platform/billing', icon: Receipt },
      { label: 'Revenue Analytics', to: '/platform/revenue', icon: LineChart },
      { label: 'Platform Analytics', to: '/platform/analytics', icon: BarChart3 },
    ],
  },
  {
    heading: 'Operations',
    items: [
      { label: 'Tasks', to: '/platform/tasks', icon: ClipboardList, badge: TeamTasksNavBadge },
      { label: 'Support & Messages', to: '/platform/tickets', icon: LifeBuoy, badge: SupportNeedsReplyNavBadge },
      { label: 'Audit Logs', to: '/platform/audit', icon: ScrollText },
      { label: 'Error Logs', to: '/platform/errors', icon: Bug },
      { label: 'System Health', to: '/platform/health', icon: Activity },
    ],
  },
  {
    heading: 'Configuration',
    items: [
      { label: 'Plans & Pricing', to: '/platform/plans', icon: Tags },
      { label: 'Platform Users', to: '/platform/users', icon: ShieldCheck },
      { label: 'Platform Settings', to: '/platform/settings', icon: Settings2 },
    ],
  },
]
