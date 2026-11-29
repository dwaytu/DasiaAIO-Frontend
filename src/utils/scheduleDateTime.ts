export const MANILA_TIME_ZONE = 'Asia/Manila'

const manilaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: MANILA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})
const manilaTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: MANILA_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export interface UtcScheduleRange {
  startTime: string
  endTime: string
}

function parseLocalDateTime(dateValue: string, timeValue: string, label: string): Date {
  const dateTime = new Date(`${dateValue}T${timeValue}`)

  if (Number.isNaN(dateTime.getTime())) {
    throw new Error(`${label} date and time are invalid.`)
  }

  return dateTime
}

export function localScheduleToUtc(
  dateValue: string,
  startTimeValue: string,
  endTimeValue: string,
): UtcScheduleRange {
  const start = parseLocalDateTime(dateValue, startTimeValue, 'Start')
  const end = parseLocalDateTime(dateValue, endTimeValue, 'End')

  if (end.getTime() <= start.getTime()) {
    end.setDate(end.getDate() + 1)
  }

  return {
    startTime: start.toISOString(),
    endTime: end.toISOString(),
  }
}

function parseInstant(value: string): Date | null {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function padInputPart(value: number): string {
  return String(value).padStart(2, '0')
}

export function toLocalDateInputValue(value: string): string {
  const date = parseInstant(value)
  if (!date) return ''

  return [
    date.getFullYear(),
    padInputPart(date.getMonth() + 1),
    padInputPart(date.getDate()),
  ].join('-')
}

export function toLocalTimeInputValue(value: string): string {
  const date = parseInstant(value)
  if (!date) return ''

  return `${padInputPart(date.getHours())}:${padInputPart(date.getMinutes())}`
}

export function toManilaDateInputValue(value: string): string {
  const date = parseInstant(value)
  if (!date) return ''
  const part = (name: Intl.DateTimeFormatPartTypes) => manilaDate.formatToParts(date).find((entry) => entry.type === name)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function toManilaTimeInputValue(value: string): string {
  const date = parseInstant(value)
  return date ? manilaTime.format(date) : ''
}

export function manilaScheduleToUtc(dateValue: string, startTimeValue: string, endTimeValue: string): UtcScheduleRange {
  const parse = (time: string) => new Date(`${dateValue}T${time}+08:00`)
  const start = parse(startTimeValue)
  const end = parse(endTimeValue)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Enter a valid schedule date and time.')
  }
  if (end <= start) end.setUTCDate(end.getUTCDate() + 1)
  return { startTime: start.toISOString(), endTime: end.toISOString() }
}
