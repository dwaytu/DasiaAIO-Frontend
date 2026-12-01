import type { WorkBook } from 'xlsx'
import { downloadWorkbook, workbookDateStamp } from './spreadsheetWorkbook'

export const RESOURCE_WORKBOOKS = {
  guards: { label: 'Guards', name: 'Full name', detail: null, reference: 'Username', context: 'Status', extra: 'Guard ID' },
  accounts: { label: 'Accounts', name: 'Full name', detail: null, reference: 'Username', context: 'Role', extra: 'Email' },
  firearms: { label: 'Firearms', name: 'Model', detail: null, reference: 'Serial number', context: 'Status', extra: 'Caliber' },
  vehicles: { label: 'Vehicles', name: 'Model', detail: 'Manufacturer', reference: 'A/C number', context: 'Status', extra: 'Plate number' },
  client_sites: { label: 'Client Sites', name: 'Site name', detail: 'Address', reference: 'Coordinates', context: 'Status', extra: null },
} as const

export type ResourceWorkbookKind = keyof typeof RESOURCE_WORKBOOKS

type ResourceValues = {
  id: string
  revision: string
  name: string
  detail: string | null
}

export type ResourceWorkbookRecord = ResourceValues & { reference: string; context: string; extra: string | null }
export type ResourceWorkbookRow = ResourceValues & { kind: ResourceWorkbookKind; rowNumber: number }

const MARKER = 'SENTINEL MDR Resource Workbook'
const VERSION_PREFIX = `${MARKER} v1 · `

function headers(kind: ResourceWorkbookKind) {
  const config = RESOURCE_WORKBOOKS[kind]
  return [
    config.reference, config.context, `${config.name} (editable)`,
    ...(config.detail ? [`${config.detail} (editable)`] : []),
    ...(config.extra ? [config.extra] : []),
    'Record ID', 'Revision',
  ]
}

export function resourceWorkbookSheet(kind: ResourceWorkbookKind, records: ResourceWorkbookRecord[]) {
  const config = RESOURCE_WORKBOOKS[kind]
  return {
    name: config.label,
    title: VERSION_PREFIX + kind,
    context: 'Edit only the marked columns. Keep Record ID and Revision, then upload this file in Import Agency Records (MDR).',
    columns: headers(kind).map((header) => ({ header, format: '@' })),
    rows: records.map((record) => [
      record.reference, record.context, record.name, ...(config.detail ? [record.detail] : []),
      ...(config.extra ? [record.extra] : []),
      record.id, record.revision,
    ]),
  }
}

export function downloadResourceWorkbook(kind: ResourceWorkbookKind, records: ResourceWorkbookRecord[]) {
  return downloadWorkbook(
    `sentinel-mdr-${kind.replace(/_/g, '-')}-${workbookDateStamp()}.xlsx`,
    [resourceWorkbookSheet(kind, records)],
  )
}

export function parseResourceWorkbook(workbook: WorkBook) {
  const markedSheets = workbook.SheetNames.filter((name) => {
    const title: unknown = workbook.Sheets[name]?.A1?.v
    return typeof title === 'string' && title.startsWith(MARKER)
  })
  if (!markedSheets.length) return null
  if (workbook.SheetNames.length !== 1) {
    throw new Error('Use one People & Resources export per MDR workbook.')
  }
  const sheet = workbook.Sheets[markedSheets[0]]
  const title = String(sheet.A1.v)
  const key = title.slice(VERSION_PREFIX.length)
  if (!title.startsWith(VERSION_PREFIX) || !Object.prototype.hasOwnProperty.call(RESOURCE_WORKBOOKS, key)) {
    throw new Error('This resource workbook version is unsupported. Download a fresh Excel export.')
  }
  const kind = key as ResourceWorkbookKind
  const columns = headers(kind)
  if (columns.some((header, index) => sheet[`${String.fromCharCode(65 + index)}3`]?.v !== header)) {
    throw new Error('The exported column headings have changed. Download a fresh file and keep the original columns.')
  }
  const lastRow = Number(sheet['!ref']?.match(/\d+$/)?.[0] ?? 3)
  const rows: ResourceWorkbookRow[] = []
  for (let rowNumber = 4; rowNumber <= lastRow; rowNumber++) {
    const cells = columns.map((_, index) => sheet[`${String.fromCharCode(65 + index)}${rowNumber}`])
    if (cells.every((cell) => !cell?.f && (cell?.v == null || cell.v === ''))) continue
    const [, , name, detail] = cells
    const id = cells[cells.length - 2]
    const revision = cells[cells.length - 1]
    const editableCells = RESOURCE_WORKBOOKS[kind].detail ? [name, detail] : [name]
    if ([...editableCells, id, revision].some((cell) => cell?.f || (cell?.v != null && typeof cell.v !== 'string'))) {
      throw new Error(`Row ${rowNumber} contains a formula or a non-text value in a resource field. Enter plain text instead.`)
    }
    if (!id?.v || !revision?.v) {
      throw new Error(`Row ${rowNumber} needs its original Record ID and Revision from the export.`)
    }
    rows.push({
      kind, rowNumber, id: id.v, revision: revision.v, name: name?.v ?? '',
      detail: RESOURCE_WORKBOOKS[kind].detail ? detail?.v || null : null,
    })
  }
  if (rows.length === 0) throw new Error('This resource workbook has no records to review.')
  return { kind, rows }
}
