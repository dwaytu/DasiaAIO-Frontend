import SentinelModal from './SentinelModal'

export type KeyboardShortcut = { keys: string[]; label: string; view?: string }

interface KeyboardShortcutsDialogProps {
  shortcuts: KeyboardShortcut[]
  characterShortcuts: boolean
  onCharacterShortcutsChange: (enabled: boolean) => void
  onClose: () => void
}

const keyStyle = 'rounded border border-border-subtle bg-surface-elevated px-2 py-1 font-mono text-xs font-semibold text-text-primary'

export default function KeyboardShortcutsDialog({ shortcuts, characterShortcuts, onCharacterShortcutsChange, onClose }: KeyboardShortcutsDialogProps) {
  return (
    <SentinelModal open onClose={onClose} title="Keyboard shortcuts">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-text-primary">
        <input
          type="checkbox"
          checked={characterShortcuts}
          onChange={(event) => onCharacterShortcutsChange(event.target.checked)}
          className="h-5 w-5 shrink-0 accent-primary"
        />
        Enable shortcuts that use only letters or symbols
      </label>
      <ul className="mt-3 space-y-3 text-sm text-text-primary">
        <li><kbd className={keyStyle}>Ctrl/Cmd + K</kbd> <span className="ml-2">Command Palette</span></li>
        <li><kbd className={keyStyle}>Esc</kbd> <span className="ml-2">Close overlay</span></li>
      </ul>
      {characterShortcuts && (
        <>
          <h3 className="mt-5 text-sm font-semibold text-text-primary">Letter and symbol shortcuts</h3>
          <ul className="mt-2 space-y-3 text-sm text-text-primary">
            <li><kbd className={keyStyle}>/</kbd> <span className="ml-2">Command Palette</span></li>
            <li><kbd className={keyStyle}>?</kbd> <span className="ml-2">Keyboard help</span></li>
            {shortcuts.map(({ keys, label }) => (
              <li key={label}>
                {keys.map((key, index) => (
                  <span key={key}>{index !== 0 && ' then '}<kbd className={keyStyle}>{key}</kbd></span>
                ))}
                <span className="ml-2">{label}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </SentinelModal>
  )
}
