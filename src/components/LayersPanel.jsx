import { useId } from 'react'
import './LayersPanel.css'

/**
 * What the globe shows, as one list of switches.
 *
 * @param {Array} groups - [{ name, layers: [{ id, name, letter, isOn, onToggle, isDisabled }] }], letter being the keyboard shortcut
 */
export default function LayersPanel({ isOpen, onOpenChange, groups }) {
  const bodyId = useId()

  const row = ({ id, name, letter, isOn, onToggle, isDisabled }) => (
    <button
      key={id}
      type="button"
      className="layer-row"
      role="switch"
      aria-checked={isOn}
      aria-keyshortcuts={letter}
      disabled={isDisabled}
      onClick={(e) => {
        onToggle()
        if (e.detail > 0) e.currentTarget.blur()  // after a click, the space bar goes back to playing the flight
      }}
    >
      <span className="layer-name">{name}</span>
      {letter && <kbd className="layer-letter" aria-hidden="true">{String.fromCodePoint(letter.codePointAt(0) - 65 + 0x24B6)}</kbd>}
      <span className="layer-switch" />
    </button>
  )

  return (
    <>
      <div className={`layers-backdrop ${isOpen ? 'visible' : ''}`} onClick={() => onOpenChange(false)} />
      <section className={`layers-panel ${isOpen ? '' : 'collapsed'}`} aria-label="Layers">
        <button type="button" className="layers-header" aria-expanded={isOpen} aria-controls={bodyId} aria-label="Layers" onClick={() => onOpenChange(!isOpen)}>
          <svg className="layers-icon" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 3L17 6.8L10 10.6L3 6.8Z" />
            <path d="M3 10.2L10 14L17 10.2" />
            <path d="M3 13.6L10 17.4L17 13.6" />
          </svg>
          <span className="layers-title">Layers</span>
          <svg className="layers-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <div className="layers-body" id={bodyId} inert={!isOpen}>
          <div className="layers-scroll">
            {groups.map(({ name, layers }) => (
              <div key={name} className="layer-group" role="group" aria-label={name}>
                <h3>{name}</h3>
                {layers.map(row)}
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}
