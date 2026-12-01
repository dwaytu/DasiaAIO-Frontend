import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import IconAction from './IconAction'

interface PaginationProps {
  label: string
  page: number
  pageCount?: number
  onPageChange: (page: number) => void
  hasNextPage?: boolean
  loading?: boolean
  summary?: ReactNode
  className?: string
  previousLabel?: string
  nextLabel?: string
}

export default function Pagination({
  label, page, pageCount, onPageChange, hasNextPage, loading = false, summary,
  className = '', previousLabel = 'Previous', nextLabel = 'Next',
}: PaginationProps) {
  const pagerRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const focusedButton = useRef<HTMLButtonElement | null>(null)
  const atStart = page <= 1
  const atEnd = !(hasNextPage ?? (pageCount !== undefined && page < pageCount))
  const pageLabel = `Page ${page}${pageCount !== undefined ? ` of ${pageCount}` : ''}`

  useLayoutEffect(() => {
    const button = focusedButton.current
    if (button?.disabled && (document.activeElement === button || document.activeElement === document.body)) {
      indicatorRef.current?.focus({ preventScroll: true })
    }
  }, [atStart, atEnd])

  useLayoutEffect(() => {
    const pager = pagerRef.current
    return () => {
      if (!pager?.contains(document.activeElement)) return
      const destination = pager.parentElement?.closest<HTMLElement>('[tabindex="-1"]')
        ?? document.getElementById('maincontent')
      // The pager may disappear after filtering or a feed refresh.
      queueMicrotask(() => {
        if (!pager.isConnected && document.activeElement === document.body) {
          destination?.focus({ preventScroll: true })
        }
      })
    }
  }, [])

  return (
    <nav ref={pagerRef} aria-label={label} className={`soc-pagination ${className}`}
      onBlur={(event) => {
        if (event.relatedTarget || !(event.target instanceof HTMLButtonElement && event.target.disabled)) {
          focusedButton.current = null
        }
      }}>
      <span role="status" aria-atomic="true" aria-busy={loading} className={summary ? undefined : 'sr-only'}>
        {summary && <span>{summary}</span>}
        <span className={summary ? 'sr-only' : undefined}>{summary ? '. ' : ''}Current {pageLabel.toLowerCase()}.</span>
      </span>
      <div className="ml-auto flex items-center gap-2">
        <IconAction label={previousLabel} tooltip="Previous page" icon={ChevronLeft} disabled={atStart}
          aria-disabled={loading || undefined} className={loading ? 'opacity-60' : undefined}
          onFocus={(event) => { focusedButton.current = event.currentTarget }}
          onClick={() => { if (!loading) onPageChange(page - 1) }} />
        <span ref={indicatorRef} tabIndex={-1} className="rounded tabular-nums focus:outline-2 focus:outline-offset-2 focus:outline-focus">
          {pageLabel}
        </span>
        <IconAction label={nextLabel} tooltip="Next page" icon={ChevronRight} disabled={atEnd}
          aria-disabled={loading || undefined} className={loading ? 'opacity-60' : undefined}
          onFocus={(event) => { focusedButton.current = event.currentTarget }}
          onClick={() => { if (!loading) onPageChange(page + 1) }} />
      </div>
    </nav>
  )
}
