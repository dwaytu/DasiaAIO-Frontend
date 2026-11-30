import { read, utils } from 'xlsx'
import { excelManilaDate, EXCEL_DATE, type WorkbookSheet } from './spreadsheetWorkbook'

const RESOURCE_SECTIONS = [
  { marker: 'GUARDS', name: 'Guards' },
  { marker: 'FIREARMS', name: 'Firearms' },
  { marker: 'VEHICLES', name: 'Vehicles' },
]

const DATE_COLUMNS = new Set(['License Expiry', 'License Validity', 'Registration Expiry', 'Insurance Expiry'])
const NUMBER_COLUMNS = new Set(['Capacity (kg)', 'Passenger Capacity'])

export function mdrWorkbookSheets(csv: string): WorkbookSheet[] {
  const workbook = read(csv, { type: 'string', raw: true })
  const source = workbook.Sheets[workbook.SheetNames[0]]
  if (!source) throw new Error('The MDR export did not include any resource lists.')
  const rows = utils.sheet_to_json<string[]>(source, { header: 1, raw: true, defval: '', blankrows: false })
  const sections = RESOURCE_SECTIONS.map(({ marker, name }) => ({
    name,
    start: rows.findIndex(([first, ...rest]) => first === marker && rest.every((value) => value === '')),
  }))

  return sections.map(({ name, start }, index) => {
    const headers = rows[start + 1]
    const end = sections[index + 1]?.start ?? rows.length
    if (start < 0 || !headers || headers[0] !== 'ID' || end <= start) {
      throw new Error('The MDR export did not include the expected resource lists.')
    }
    const columns = headers.filter(Boolean)
    return {
      name,
      title: `SENTINEL | MDR ${name.toLowerCase()}`,
      context: 'Current agency resource records',
      columns: columns.map((header) => DATE_COLUMNS.has(header) ? { header, format: EXCEL_DATE } : header),
      rows: rows.slice(start + 2, end).map((row) => columns.map((header, column) => {
        const value = row[column]
        if (!value) return null
        if (DATE_COLUMNS.has(header)) return excelManilaDate(value) ?? value
        if (NUMBER_COLUMNS.has(header) && Number.isFinite(Number(value))) return Number(value)
        return value
      })),
    }
  })
}
