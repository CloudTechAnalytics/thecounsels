import * as React from 'react'
import { X, Info } from 'lucide-react'
import { Badge } from '@/shared/components/ui/badge'
import { Input } from '@/shared/components/ui/input'
import { Label } from '@/shared/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/components/ui/tooltip'
import { cn } from '@/shared/lib/utils'
import type { GrowthStage, ScoreItem } from '@/shared/types/growth.types'
import { COUNTRY_CODES, STAGE_META, countryName } from '../lib/constants'
import type { PlatformPerson } from '../types'

export const NONE = '__none__'

export function StageBadge({ stage, className }: { stage: GrowthStage; className?: string }) {
  const m = STAGE_META[stage]
  return (
    <Badge variant={m.variant} className={className}>
      {m.label}
    </Badge>
  )
}

export function scoreTone(score: number) {
  if (score >= 70) return 'text-success bg-success/12'
  if (score >= 40) return 'text-warning bg-warning/15'
  return 'text-muted-foreground bg-muted'
}

/** Compact score with the reasons on hover. */
export function ScorePill({ score, breakdown }: { score: number; breakdown?: ScoreItem[] }) {
  const pill = (
    <span className={cn('inline-flex min-w-9 justify-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums', scoreTone(score))}>
      {score}
    </span>
  )
  if (!breakdown?.length) return pill
  return (
    <Tooltip>
      <TooltipTrigger asChild>{pill}</TooltipTrigger>
      <TooltipContent className="max-w-xs space-y-1 text-xs">
        <p className="font-semibold">Fit &amp; engagement score: {score}/100</p>
        {breakdown.map((b) => (
          <p key={b.key}>
            <span className="tabular-nums">
              {b.points}/{b.max}
            </span>{' '}
            · {b.label}
          </p>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

export function ScoreBreakdown({ score, breakdown }: { score: number; breakdown: ScoreItem[] }) {
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <span className="font-display text-3xl font-semibold tabular-nums">{score}</span>
        <span className="text-sm text-muted-foreground">/ 100</span>
      </div>
      <ul className="space-y-2.5">
        {breakdown.map((b) => (
          <li key={b.key}>
            <div className="flex items-center justify-between text-sm">
              <span>{b.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {b.points}/{b.max}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${b.max ? (b.points / b.max) * 100 : 0}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{b.reason}</p>
          </li>
        ))}
      </ul>
      <p className="flex gap-1.5 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Measures fit and engagement from what has been recorded — it is not proof that they will buy.
      </p>
    </div>
  )
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** Free-text chips (tags, practice areas, pain points) with optional suggestions. */
export function ChipsInput({
  value,
  onChange,
  suggestions = [],
  placeholder,
}: {
  value: string[]
  onChange: (v: string[]) => void
  suggestions?: readonly string[]
  placeholder?: string
}) {
  const [draft, setDraft] = React.useState('')
  const listId = React.useId()
  const add = (v: string) => {
    const t = v.trim()
    if (t && !value.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...value, t])
    setDraft('')
  }
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <Badge key={v} variant="secondary" className="gap-1 pr-1">
              {v}
              <button type="button" aria-label={`Remove ${v}`} className="rounded p-0.5 hover:bg-background/60" onClick={() => onChange(value.filter((x) => x !== v))}>
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        list={suggestions.length ? listId : undefined}
        value={draft}
        placeholder={placeholder ?? 'Type and press Enter'}
        onChange={(e) => {
          const v = e.target.value
          // Picking a datalist suggestion fires a change with the full value.
          if (suggestions.includes(v)) add(v)
          else setDraft(v)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add(draft)
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1))
          }
        }}
        onBlur={() => draft && add(draft)}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.filter((s) => !value.includes(s)).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  )
}

export function personName(p: PlatformPerson | undefined | null) {
  return p ? p.full_name || p.email || 'Unknown' : 'Unassigned'
}

export function OwnerSelect({
  value,
  onChange,
  people,
  allowNone = true,
  className,
}: {
  value: string | null
  onChange: (v: string | null) => void
  people: PlatformPerson[]
  allowNone?: boolean
  className?: string
}) {
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
      <SelectTrigger className={className}>
        <SelectValue placeholder="Owner" />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value={NONE}>Unassigned</SelectItem>}
        {people.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {personName(p)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function CountrySelect({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
      <SelectTrigger>
        <SelectValue placeholder="Country" />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        <SelectItem value={NONE}>Not recorded</SelectItem>
        {COUNTRY_CODES.map((c) => (
          <SelectItem key={c} value={c}>
            {countryName(c)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string; count?: number }[]
}) {
  return (
    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
            value === o.value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
          {o.count ? <span className="ml-1.5 rounded bg-primary/12 px-1.5 text-xs text-primary">{o.count}</span> : null}
        </button>
      ))}
    </div>
  )
}
