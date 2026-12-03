import { read } from 'xlsx'
import { buildWorkbook, EXCEL_DATE, type WorkbookCell, type WorkbookSheet } from '../spreadsheetWorkbook'

const sheet: WorkbookSheet = {
  name: 'Fixture',
  title: 'Export fixture',
  columns: ['Text', 'Number', 'Flag', { header: 'Date', format: EXCEL_DATE }],
  rows: [],
}

describe('spreadsheet workbook export', () => {
  it('preserves formula-like text and supported scalar cell types', async () => {
    const text = '=Fictional label'
    const bytes = await buildWorkbook([{ ...sheet, rows: [[text, 42, true, new Date('2026-01-15T00:00:00Z')]] }])
    const result = read(bytes, { type: 'array', cellDates: true }).Sheets.Fixture

    expect(result.A4).toMatchObject({ t: 's', v: text })
    expect(result.A4.f).toBeUndefined()
    expect(result.B4).toMatchObject({ t: 'n', v: 42 })
    expect(result.C4).toMatchObject({ t: 'b', v: true })
    expect(result.D4).toMatchObject({ t: 'd', v: new Date('2026-01-15T00:00:00Z') })
  })

  it('rejects structured values from runtime data in cells and labels', async () => {
    const structuredValue = { formula: '1+1' }

    await expect(buildWorkbook([{ ...sheet, rows: [[structuredValue as unknown as WorkbookCell]] }]))
      .rejects.toThrow('A workbook cell contains unsupported data.')
    await expect(buildWorkbook([{ ...sheet, title: structuredValue as unknown as string }]))
      .rejects.toThrow('Workbook labels must be plain text.')
  })
})
