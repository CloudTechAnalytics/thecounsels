import { useAuth } from '@/features/auth/context/auth-provider'
import { isFullPlatformAdmin, platformCan, type PlatformArea } from '@/features/platform/lib/platform-access'

/** The signed-in platform user's role: `full` = owner/admin; `can(area)` per platform-access.ts. */
export function usePlatformAccess() {
  const { profile } = useAuth()
  const role = profile?.platform_role ?? null
  return { role, full: isFullPlatformAdmin(role), can: (area: PlatformArea) => platformCan(role, area) }
}
