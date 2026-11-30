import { useRef, useState } from 'react'
import { Download } from 'lucide-react'

export default function WorkbookExportButton({ onExport, disabled, className, title = 'Export Excel workbook' }: {
  onExport: () => Promise<void>
  disabled?: boolean
  className?: string
  title?: string
}) {
  const busy = useRef(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState(false)

  const run = async () => {
    if (busy.current) return
    busy.current = true
    setExporting(true)
    setError(false)
    try {
      await onExport()
    } catch {
      setError(true)
    } finally {
      busy.current = false
      setExporting(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => void run()} disabled={disabled || exporting} className={className} title={title} aria-busy={exporting}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {exporting ? 'Exporting…' : 'Export Excel'}
      </button>
      {error && <span role="alert" className="text-sm text-danger-text">Excel export failed. Try again.</span>}
    </>
  )
}
