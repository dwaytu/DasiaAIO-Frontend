import { Command, Search } from 'lucide-react'
import { FC, KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useOverlayFocus } from '../../hooks/useOverlayFocus'
import type { SidebarItem } from '../Sidebar'

type PaletteCommand = {
  id: string
  label: string
  group: 'Navigation' | 'Quick Actions'
  view: string
  searchTerms?: string
}

interface CommandPaletteProps {
  navItems: SidebarItem[]
  onNavigate: (view: string) => void
  onClose: () => void
}

const navigationAliases: Record<string, string> = {
  'armored-cars': 'fleet',
  'operations-map': 'incidents maps',
}

const quickActions: PaletteCommand[] = [
  { id: 'dispatch-guard', label: 'Open Schedule to dispatch a guard', group: 'Quick Actions', view: 'schedule', searchTerms: 'dispatch guard' },
  { id: 'firearm-return', label: 'Open Assign Equipment to log a return', group: 'Quick Actions', view: 'allocation', searchTerms: 'log firearm return' },
]

const CommandPalette: FC<CommandPaletteProps> = ({ navItems, onNavigate, onClose }) => {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const titleId = useId()
  const panelRef = useRef<HTMLElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  useOverlayFocus(panelRef, inputRef, onClose)

  const commands = useMemo(() => {
    const availableViews = new Set(navItems.map((item) => item.view))
    const navigationCommands: PaletteCommand[] = navItems.map(({ view, label }) => ({
      id: view,
      label,
      group: 'Navigation',
      view,
      searchTerms: navigationAliases[view],
    }))
    const all = [...navigationCommands, ...quickActions.filter((command) => availableViews.has(command.view))]
    const normalized = query.trim().toLowerCase()
    return normalized
      ? all.filter((command) => `${command.label} ${command.searchTerms ?? ''}`.toLowerCase().includes(normalized))
      : all
  }, [navItems, query])

  useEffect(() => {
    setActiveIndex((current) => Math.max(0, Math.min(current, commands.length - 1)))
  }, [commands.length])

  const runCommand = (command: PaletteCommand | undefined) => {
    if (!command) return
    onNavigate(command.view)
    onClose()
  }

  const focusCommand = (index: number) => {
    resultsRef.current?.querySelector<HTMLButtonElement>(`[data-command-index="${index}"]`)?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && commands.length > 0) {
      event.preventDefault()
      focusCommand(event.key === 'ArrowDown' ? 0 : commands.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      runCommand(commands[activeIndex])
    }
  }

  return (
    <div className="fixed inset-0 z-(--z-modal) flex items-start justify-center bg-(--color-overlay) p-4 pt-[12dvh] backdrop-blur-[var(--modal-backdrop-blur)]" role="presentation" onMouseDown={onClose}>
      <section
        ref={panelRef}
        tabIndex={-1}
        className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-lg border border-border-elevated bg-surface shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id={titleId} className="shrink-0 border-b border-border-subtle px-4 py-3 text-base font-semibold text-text-primary">Command palette</h2>
        <label className="m-1 flex shrink-0 items-center gap-3 rounded border-b border-border-subtle px-3 py-2 focus-within:outline-2 focus-within:outline-focus">
          <Search className="h-5 w-5 shrink-0 text-text-tertiary" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
              if (resultsRef.current) resultsRef.current.scrollTop = 0
            }}
            onKeyDown={handleKeyDown}
            className="min-h-9 min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-tertiary"
            placeholder="Search pages and shortcuts"
            aria-label="Search pages and shortcuts"
          />
          <kbd className="hidden rounded border border-border-subtle bg-surface-elevated px-1.5 py-0.5 text-[10px] font-semibold text-text-secondary sm:block">Esc</kbd>
        </label>
        <div ref={resultsRef} className="min-h-0 max-h-[min(48dvh,28rem)] overflow-y-auto overscroll-contain p-2">
          {(['Navigation', 'Quick Actions'] as const).map((group) => {
            const groupCommands = commands.filter((command) => command.group === group)
            if (groupCommands.length === 0) return null
            return (
              <div key={group} className="mb-3 last:mb-0">
                <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-text-tertiary">{group}</p>
                {groupCommands.map((command) => {
                  const commandIndex = commands.indexOf(command)
                  return (
                    <button
                      key={command.id}
                      type="button"
                      data-command-index={commandIndex}
                      onFocus={() => setActiveIndex(commandIndex)}
                      onMouseEnter={() => setActiveIndex(commandIndex)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault()
                          const offset = event.key === 'ArrowDown' ? 1 : -1
                          const nextIndex = commandIndex + offset
                          if (nextIndex < 0) inputRef.current?.focus()
                          else focusCommand(nextIndex)
                        }
                      }}
                      onClick={() => runCommand(command)}
                      className={`flex min-h-11 w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring) ${
                        activeIndex === commandIndex ? 'bg-info-bg text-info-text' : 'text-text-primary hover:bg-surface-hover'
                      }`}
                    >
                      {command.label}
                      <Command className="h-3.5 w-3.5 text-text-tertiary" aria-hidden="true" />
                    </button>
                  )
                })}
              </div>
            )
          })}
          {commands.length === 0 ? <p className="px-3 py-6 text-center text-sm text-text-secondary" role="status">No matching pages or shortcuts.</p> : null}
        </div>
        <div className="flex shrink-0 justify-end border-t border-border-subtle px-3 py-2">
          <button type="button" className="soc-btn-neutral min-h-11" onClick={onClose}>Close command palette</button>
        </div>
      </section>
    </div>
  )
}

export default CommandPalette
