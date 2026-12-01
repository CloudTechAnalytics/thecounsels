import type {
  GrowthContactRow,
  GrowthFirmRow,
  GrowthFollowupRow,
  GrowthLeadRow,
  GrowthStage,
  GrowthSource,
} from '@/shared/types/growth.types'

export type LeadFirmRef = Pick<GrowthFirmRow, 'id' | 'name' | 'country' | 'city' | 'size_band' | 'domain' | 'organization_id' | 'firm_type' | 'public_email' | 'public_phone'>
export type LeadContactRef = Pick<
  GrowthContactRow,
  'id' | 'full_name' | 'job_title' | 'email' | 'phone' | 'is_decision_maker' | 'email_verified' | 'phone_verified' | 'do_not_contact_at' | 'linkedin_url'
>

export type LeadWithRefs = GrowthLeadRow & {
  firm: LeadFirmRef | null
  contact: LeadContactRef | null
}

export type FollowupWithRefs = GrowthFollowupRow & {
  lead: { id: string; stage: GrowthStage; firm: { id: string; name: string } | null } | null
  contact: { id: string; full_name: string } | null
}

export type ContactWithFirm = GrowthContactRow & { firm: { id: string; name: string } | null }

export type PlanOption = { id: string; key: string; name: string; max_users: number | null; price_monthly: number | null }

export type LinkedSubscription = {
  organization_id: string
  status: string
  trial_ends_at: string | null
  plan_name: string | null
}

export type PlatformPerson = { id: string; full_name: string | null; email: string | null; platform_role: string | null }

export type LeadFilters = {
  search: string
  owner: string // 'all' | 'me' | 'none' | uuid
  source: GrowthSource | 'all'
  stage: GrowthStage | 'open' | 'all'
  minScore: number
  tag: string
}

export type LeadFormInput = {
  firm: { id?: string } & Partial<Pick<GrowthFirmRow, 'name' | 'firm_type' | 'website' | 'country' | 'city' | 'size_band' | 'lawyer_count' | 'practice_areas'>>
  contact: ({ id?: string } & Partial<Pick<GrowthContactRow, 'full_name' | 'job_title' | 'email' | 'phone' | 'linkedin_url' | 'is_decision_maker' | 'email_verified' | 'phone_verified'>>) | null
  lead: Partial<
    Pick<GrowthLeadRow, 'stage' | 'owner_id' | 'source' | 'source_detail' | 'pain_points' | 'interest_level' | 'expected_plan_id' | 'expected_seats' | 'estimated_mrr' | 'tags' | 'research_notes'>
  >
}
