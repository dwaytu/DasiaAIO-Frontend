import { performanceWorkbookSheet, resolveUnavailable, type PerformanceExportRow } from '../../utils/analyticsPresentation'

describe('Phase 5 analytics presentation', () => {
  it('uses the reported unavailable count and safely derives a legacy fallback', () => {
    expect(resolveUnavailable(10, 4, 6)).toBe(6)
    expect(resolveUnavailable(10, 4)).toBe(6)
    expect(resolveUnavailable(2, 4)).toBe(0)
  })

  it('exports guard performance metrics as typed workbook values', () => {
    const guards: PerformanceExportRow[] = [{
        guardName: 'Dela Cruz, Juan',
        totalShifts: 5,
        attendedShifts: 4,
        attendanceRate: 80,
        lateCheckIns: 1,
        completedShifts: 4,
        noShows: 1,
        incidentReportsSubmitted: 2,
        averageClientRating: 4.5,
        evaluationCount: 2,
        meritScore: 87,
        replacementFrequency: 1,
      }]

    const workbook = performanceWorkbookSheet(guards, 'Selected period')

    expect(workbook.columns[1]).toMatchObject({ header: 'Attendance rate', format: '0.0%' })
    expect(workbook.rows).toHaveLength(1)
    expect(workbook.rows[0]).toEqual(['Dela Cruz, Juan', 0.8, 4, 5, 1, 4, 1, 2, 4.5, 2, 87, 1, undefined, undefined, undefined, undefined])
  })
})
