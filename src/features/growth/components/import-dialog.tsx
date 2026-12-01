import * as React from 'react'
import { FileSpreadsheet, Upload, Download, AlertTriangle, CheckCircle2, Undo2 } from 'lucide-react'
import { useAuth } from '@/features/auth/context/auth-provider'
import { Badge } from '@/shared/components/ui/badge'
import { Button } from '@/shared/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/ui/table'
import { toast } from '@/shared/components/ui/sonner'
import { exportToCsv } from '@/shared/lib/export-excel'
import { errorMessage } from '@/shared/lib/errors'
import type { ImportResult } from '@/shared/types/growth.types'
import { useImportLeads, usePlatformPeople, useUndoImport } from '../hooks/use-growth'
import { IMPORT_FIELDS, IMPORT_TEMPLATE_ROWS, autoMapHeaders, prepareRows, readSpreadsheet, type ImportMapping, type PreparedRow } from '../lib/csv'
import { STAGE_META, countryName } from '../lib/constants'
import { Field, NONE, OwnerSelect } from './growth-ui'

type Step = 'upload' | 'map' | 'preview' | 'done'
const MAX_ROWS = 2000

export function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { userId } = useAuth()
  const { data: people = [] } = usePlatformPeople()
  const run = useImportLeads()
  const undo = useUndoImport()
  const [step, setStep] = React.useState<Step>('upload')
  const [fileName, setFileName] = React.useState('')
  const [headers, setHeaders] = React.useState<string[]>([])
  const [rawRows, setRawRows] = React.useState<Record<string, unknown>[]>([])
  const [mapping, setMapping] = React.useState<ImportMapping>({})
  const [owner, setOwner] = React.useState<string | null>(userId)
  const [result, setResult] = React.useState<ImportResult | null>(null)
  const [undone, setUndone] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (open) {
      setStep('upload')
      setFileName('')
      setHeaders([])
      setRawRows([])
      setMapping({})
      setOwner(userId)
      setResult(null)
      setUndone(false)
    }
  }, [open, userId])

  const prepared: PreparedRow[] = React.useMemo(() => (step === 'preview' ? prepareRows(rawRows, mapping) : []), [step, rawRows, mapping])
  const valid = prepared.filter((p) => p.errors.length === 0)
  const invalid = prepared.filter((p) => p.errors.length > 0)
  const warned = valid.filter((p) => p.warnings.length > 0)
  const dupes = valid.filter((p) => p.duplicateOf)

  const loadFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) return toast.error('That file is over 5 MB')
    try {
      const { headers: h, rows } = await readSpreadsheet(file)
      if (!h.length || !rows.length) return toast.error('No rows found', { description: 'The first sheet needs a header row and at least one row of data.' })
      if (rows.length > MAX_ROWS) return toast.error(`Import at most ${MAX_ROWS.toLocaleString()} rows at a time`, { description: `This file has ${rows.length.toLocaleString()}. Split it and import in parts.` })
      setFileName(file.name)
      setHeaders(h)
      setRawRows(rows)
      setMapping(autoMapHeaders(h))
      setStep('map')
    } catch (err) {
      toast.error('Could not read that file', { description: errorMessage(err) })
    }
  }

  const doImport = async () => {
    try {
      const r = await run.mutateAsync({ rows: valid.map((p) => p.row), fileName, ownerId: owner })
      setResult(r)
      setStep('done')
    } catch (err) {
      toast.error('Import failed — nothing was saved', { description: errorMessage(err) })
    }
  }

  const doUndo = async () => {
    if (!result) return
    try {
      const r = await undo.mutateAsync(result.batch_id)
      setUndone(true)
      toast.success('Import undone', { description: `Removed ${r.leads} leads, ${r.contacts} contacts and ${r.firms} firms it created.` })
    } catch (err) {
      toast.error('Could not undo', { description: errorMessage(err) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import leads</DialogTitle>
          <DialogDescription>
            {step === 'upload' && 'CSV or Excel. One row per person or firm. Duplicates are matched and merged, never doubled.'}
            {step === 'map' && `${fileName} · ${rawRows.length.toLocaleString()} rows. Check which column feeds each field.`}
            {step === 'preview' && 'Review before anything is saved.'}
            {step === 'done' && 'Import finished.'}
          </DialogDescription>
        </DialogHeader>

        {step === 'upload' && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); void loadFile(e.dataTransfer.files[0]) }}
              className={`flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed p-10 text-center transition-colors ${dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'}`}
            >
              <Upload className="h-8 w-8 text-primary" />
              <span className="text-sm font-medium">Drop a file here or click to choose</span>
              <span className="text-xs text-muted-foreground">.csv, .xlsx or .xls · up to {MAX_ROWS.toLocaleString()} rows</span>
            </button>
            <input ref={inputRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(e) => void loadFile(e.target.files?.[0])} />
            <Button variant="outline" size="sm" onClick={() => exportToCsv('counsel-growth-import-template', { name: 'Leads', rows: IMPORT_TEMPLATE_ROWS })}>
              <Download className="h-4 w-4" /> Download a template
            </Button>
          </div>
        )}

        {step === 'map' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {IMPORT_FIELDS.map((f) => (
              <Field key={f.key} label={f.label + (f.required ? ' *' : '')}>
                <Select value={mapping[f.key] ?? NONE} onValueChange={(v) => setMapping({ ...mapping, [f.key]: v === NONE ? undefined : v })}>
                  <SelectTrigger className={mapping[f.key] ? '' : 'text-muted-foreground'}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>— Not in this file —</SelectItem>
                    {headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            ))}
          </div>
        )}

        {step === 'preview' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge variant="success">{valid.length} ready</Badge>
              {dupes.length > 0 && <Badge variant="default">{dupes.length} repeat a firm in this file</Badge>}
              {warned.length > 0 && <Badge variant="warning">{warned.length} with warnings</Badge>}
              {invalid.length > 0 && <Badge variant="destructive">{invalid.length} will be skipped</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">
              Rows matching a firm or contact already in Growth (by email, website domain or firm name) are merged into it. Records that asked not to be contacted stay suppressed.
            </p>
            <Field label="Owner for new leads" className="max-w-xs"><OwnerSelect value={owner} onChange={setOwner} people={people} /></Field>
            <div className="max-h-80 overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">Row</TableHead>
                    <TableHead>Firm</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead>Country</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prepared.slice(0, 200).map((p) => (
                    <TableRow key={p.index} className={p.errors.length ? 'bg-destructive/5' : undefined}>
                      <TableCell className="tabular-nums text-muted-foreground">{p.index}</TableCell>
                      <TableCell className="font-medium">{p.row.firm_name || '—'}</TableCell>
                      <TableCell className="text-sm">
                        {p.row.contact_name ?? ''}
                        {p.row.email && <span className="block text-xs text-muted-foreground">{p.row.email}</span>}
                      </TableCell>
                      <TableCell className="text-sm">{p.row.country ? countryName(p.row.country) : '—'}</TableCell>
                      <TableCell className="text-sm">{STAGE_META[p.row.stage ?? 'new'].label}</TableCell>
                      <TableCell className="text-xs">
                        {[...p.errors].map((e) => <span key={e} className="block text-destructive">{e}</span>)}
                        {p.warnings.map((w) => <span key={w} className="block text-warning">{w}</span>)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {prepared.length > 200 && <p className="text-xs text-muted-foreground">Showing the first 200 of {prepared.length.toLocaleString()} rows.</p>}
          </div>
        )}

        {step === 'done' && result && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">New leads</p><p className="font-display text-2xl font-semibold">{result.created}</p></div>
              <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Merged into existing</p><p className="font-display text-2xl font-semibold">{result.merged}</p></div>
              <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Skipped</p><p className="font-display text-2xl font-semibold">{result.skipped + invalid.length}</p></div>
            </div>
            {result.report.some((r) => r.status === 'skipped') && (
              <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
                <p className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4 text-warning" /> Skipped by the server</p>
                {result.report.filter((r) => r.status === 'skipped').slice(0, 20).map((r) => (
                  <p key={r.row} className="text-xs text-muted-foreground">Row {valid[r.row - 1]?.index ?? r.row}: {r.reason}</p>
                ))}
              </div>
            )}
            {undone ? (
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4" /> This import has been undone.</p>
            ) : (
              <p className="text-xs text-muted-foreground">Imported by mistake? Undo removes the leads, contacts and firms this import created (merges into existing records are kept).</p>
            )}
          </div>
        )}

        <DialogFooter>
          {step === 'map' && (
            <>
              <Button variant="ghost" onClick={() => setStep('upload')}>Back</Button>
              <Button disabled={!mapping.firm_name} onClick={() => setStep('preview')}>Preview</Button>
            </>
          )}
          {step === 'preview' && (
            <>
              <Button variant="ghost" onClick={() => setStep('map')}>Back</Button>
              <Button disabled={valid.length === 0} loading={run.isPending} onClick={doImport}>
                <FileSpreadsheet className="h-4 w-4" /> Import {valid.length} rows
              </Button>
            </>
          )}
          {step === 'done' && (
            <>
              {!undone && <Button variant="outline" loading={undo.isPending} onClick={doUndo}><Undo2 className="h-4 w-4" /> Undo import</Button>}
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
