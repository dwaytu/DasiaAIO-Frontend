import { MANILA_TIME_ZONE, toManilaDateInputValue } from './scheduleDateTime'

export const EXCEL_DATE = 'dd mmm yyyy'
export const EXCEL_DATE_TIME = 'dd mmm yyyy hh:mm'
export const EXCEL_DECIMAL = '#,##0.00'
export const EXCEL_PERCENT = '0.0%'

export type WorkbookCell = string | number | boolean | Date | null | undefined

export type WorkbookSheet = {
  name: string
  title: string
  context?: string
  frozenColumns?: number
  columns: readonly (string | { header: string; width?: number; format?: string })[]
  rows: ReadonlyArray<readonly WorkbookCell[]>
}

const manilaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: MANILA_TIME_ZONE,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

export function excelManilaDate(value?: string | null, includeTime = false): Date | null {
  if (!value) return null
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.getTime())) return null
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : toManilaDateInputValue(parsed.toISOString())
  return new Date(`${date}T${includeTime ? manilaClock.format(parsed) : '00:00:00'}Z`)
}

export function workbookDateStamp(value = new Date()): string {
  return toManilaDateInputValue(value.toISOString())
}

const HEADER_ROW = 3
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function workbookText(value: unknown): string {
  if (typeof value === 'string') return value
  throw new Error('Workbook labels must be plain text.')
}

function workbookCell(value: unknown): WorkbookCell {
  if (value == null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) {
    return value
  }
  throw new Error('A workbook cell contains unsupported data. Export supports text, numbers, dates, and booleans.')
}

function textWidth(value: string): number {
  return Math.max(...value.split(/\r?\n/).map((line) => line.length))
}

export async function buildWorkbook(sheets: readonly WorkbookSheet[]): Promise<ArrayBuffer> {
  const { Workbook } = await import('exceljs')
  const workbook = new Workbook()
  workbook.creator = 'SENTINEL'

  for (const { name, title, context, columns, rows, frozenColumns = 0 } of sheets) {
    const sheet = workbook.addWorksheet(workbookText(name), {
      views: [{ state: 'frozen', xSplit: frozenColumns, ySplit: HEADER_ROW, showGridLines: false }],
    })
    const specs = columns.map((column) => typeof column === 'string'
      ? { header: column }
      : { ...column, header: workbookText(column?.header) })
    const widths = specs.map(({ width, header, format }, column) => {
      if (width !== undefined) return width
      let longest = Math.max(header.length + 5, format === EXCEL_DATE_TIME ? 22 : 13)
      for (const row of rows) {
        const value = row[column]
        if (typeof value === 'string') longest = Math.max(longest, textWidth(value) + 3)
      }
      return Math.min(45, longest)
    })
    widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width })
    specs.forEach(({ format }, index) => {
      if (format) sheet.getColumn(index + 1).numFmt = format
    })

    sheet.mergeCells(1, 1, 1, specs.length)
    const heading = sheet.getCell(1, 1)
    heading.value = workbookText(title)
    heading.font = { name: 'Calibri', size: 17, bold: true, color: { argb: 'FFFFFFFF' } }
    heading.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF142538' } }
    heading.alignment = { vertical: 'middle', indent: 1 }
    sheet.getRow(1).height = 33

    sheet.mergeCells(2, 1, 2, specs.length)
    const meta = sheet.getCell(2, 1)
    const recordCount = `${rows.length.toLocaleString('en-PH')} ${rows.length === 1 ? 'record' : 'records'}`
    meta.value = [workbookText(context ?? ''), recordCount].filter(Boolean).join('  |  ')
    meta.font = { name: 'Calibri', size: 11, color: { argb: 'FF334B60' } }
    meta.alignment = { vertical: 'middle', wrapText: true, indent: 1 }
    const metaWidth = widths.reduce((sum, width) => sum + width, 0)
    sheet.getRow(2).height = Math.max(25, Math.ceil(String(meta.value).length / Math.max(20, metaWidth - 5)) * 15 + 8)

    const header = sheet.getRow(HEADER_ROW)
    header.values = specs.map(({ header }) => header)
    header.height = 30
    header.eachCell((cell) => {
      cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF176179' } }
      cell.alignment = { vertical: 'middle', wrapText: true }
    })

    rows.forEach((values, index) => {
      const row = sheet.addRow(values.map(workbookCell))
      let lines = 1
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        if (typeof cell.value === 'string') {
          const availableWidth = Math.max(1, widths[column - 1] - 2)
          lines = Math.max(lines, cell.value.split(/\r?\n/).reduce(
            (count, line) => count + Math.max(1, Math.ceil(line.length / availableWidth)), 0,
          ))
        }
        cell.font = { name: 'Calibri', size: 11, color: { argb: 'FF172B3B' } }
        cell.alignment = { vertical: 'middle', wrapText: true }
        if (index % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F6FA' } }
      })
      row.height = Math.min(408, Math.max(20, 14 * lines + 6))
    })
    sheet.autoFilter = {
      from: { row: HEADER_ROW, column: 1 },
      to: { row: HEADER_ROW + rows.length, column: specs.length },
    }
  }
  const output = await workbook.xlsx.writeBuffer()
  return new Uint8Array(output).buffer
}

export async function downloadWorkbook(filename: string, sheets: readonly WorkbookSheet[]): Promise<void> {
  const workbook = await buildWorkbook(sheets)
  const url = URL.createObjectURL(new Blob([workbook], { type: XLSX_MIME }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${filename}.xlsx`
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}
