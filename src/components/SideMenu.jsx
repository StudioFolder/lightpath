import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import './SideMenu.css'

const PAGES = { about: 'About', data: 'Data', layers: 'Layers' }

const LINKS = { a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" /> }

// After a click, the space bar goes back to playing the flight
const letGo = (e) => {
  if (e.detail > 0) e.currentTarget.blur()
}

/** A title that opens and closes the text below it */
function Fold({ title, children }) {
  const textId = useId()
  const [isOpen, setIsOpen] = useState(false)
  return (
    <div className="side-fold">
      <h3>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={textId}
          onClick={(e) => {
            setIsOpen(!isOpen)
            letGo(e)
          }}
        >
          {title}
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5H10" /><path d="M5 0V10" /></svg>
        </button>
      </h3>
      <div className="fold-text" id={textId} inert={!isOpen}><div>{children}</div></div>
    </div>
  )
}

/** about.md: the text, then a fold for every `##` heading */
const About = memo(({ text }) => {
  const [intro, ...folds] = text.split(/^## /m)
  return (
    <>
      <ReactMarkdown components={LINKS}>{intro}</ReactMarkdown>
      {folds.map(fold => {
        const [title, ...lines] = fold.split('\n')
        return <Fold key={title} title={title}><ReactMarkdown components={LINKS}>{lines.join('\n')}</ReactMarkdown></Fold>
      })}
    </>
  )
})

/** data.md as a list: every "- Name: source" is a row, and the aurora's has a note about what is on the globe now */
const Data = memo(({ text, auroraNote }) => {
  const components = useMemo(() => ({
    ...LINKS,
    h2: 'h3',
    li: ({ children }) => {
      const [first, ...rest] = [children].flat()
      if (typeof first !== 'string' || !first.includes(': ')) return <li className="whole">{children}</li>
      const [name, ...start] = first.split(': ')
      return (
        <li>
          <span>{name}</span>
          <span>
            {start.join(': ')}{rest}
            {name === 'Aurora' && auroraNote && <em>{auroraNote}</em>}
          </span>
        </li>
      )
    },
  }), [auroraNote])

  return <ReactMarkdown components={components}>{text.replaceAll('CC BY 4.0', 'CC\u00a0BY\u00a04.0')}</ReactMarkdown>
})

/** A choice between two */
const Choice = ({ name, options, chosen, onChoose, isDisabled }) => (
  <div role="radiogroup" aria-label={name}>
    <h3>{name}</h3>
    <div className={`choice ${chosen === options[1] ? 'second' : ''} ${isDisabled ? 'disabled' : ''}`}>
      {options.map(option => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === chosen}
          disabled={isDisabled}
          onClick={(e) => {
            onChoose(option)
            letGo(e)
          }}
        >
          {option}
        </button>
      ))}
    </div>
  </div>
)

/** A tick, or a dot in the group where only one can be on */
const Mark = ({ isDot }) => (
  <svg className={`layer-mark ${isDot ? 'dot' : 'tick'}`} viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r="9.375" />
    {isDot ? <circle cx="10" cy="10" r="4.75" /> : <path d="M6 10.25 8.75 13 14 7.5" />}
  </svg>
)

/** How the globe is seen, then what it shows, as one list */
function Layers({ choices, groups }) {
  const list = groups.map(({ name, layers, isOneAtATime }) => (
    <div key={name} role="group" aria-label={name}>
      <h3>{name}</h3>
      {layers.map(({ id, name, letter, isOn, onToggle, isDisabled }) => (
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
            letGo(e)
          }}
        >
          <Mark isDot={isOneAtATime} />
          <span className="layer-name">{name}</span>
          {letter && <kbd className="layer-letter" aria-hidden="true">{String.fromCodePoint(letter.codePointAt(0) - 65 + 0x24B6)}</kbd>}
        </button>
      ))}
    </div>
  ))

  return (
    <>
      <div className="choices">{choices.map(choice => <Choice key={choice.name} {...choice} />)}</div>
      {list}
    </>
  )
}

const CLICK_PX = 6           // a longer way with the button pressed turns the globe, it isn't a click
const LEAVE_MS = 250         // the Layers panel waits this long, so that it survives a slip of the mouse

/**
 * About, Data and Layers, as three words. On computers and tablets About and Data open in a slider from
 * the right edge, and Layers in a glass panel below its word: with the mouse over it (unless the slider is
 * open), or to stay with a click. On phones they are the tabs of a glass panel, which opens where the
 * search panel does.
 *
 * @param {'about' | 'data' | 'layers' | null} page - the open one, null for none
 * @param {(page: string | null) => void} onPage
 * @param {{ about: string, data: string }} texts - Markdown
 * @param {Array} choices - above the layers: [{ name, options: [first, second], chosen, onChoose, isDisabled }]
 * @param {Array} groups - of layers: [{ name, isOneAtATime, layers: [{ id, name, letter, isOn, onToggle, isDisabled }] }], letter being the keyboard shortcut
 * @param {string | null} auroraNote - where the aurora on the globe comes from
 * @param {boolean} [isInMenu] - on phones, where one page is always open
 */
export default function SideMenu({ page, onPage, texts, choices, groups, auroraNote, isInMenu = false }) {
  const panelId = useId(), layersId = useId()
  const [isOverLayers, setIsOverLayers] = useState(false)
  const leaving = useRef(null)
  const open = page ?? (isInMenu ? 'layers' : null)
  const inPanel = isInMenu ? Object.keys(PAGES) : ['about', 'data']
  const isPanelOpen = inPanel.includes(open), areLayersOpen = !isInMenu && (open === 'layers' || isOverLayers && !isPanelOpen)
  const [shown, setShown] = useState(isPanelOpen ? open : inPanel[0])      // stays while the slider closes
  if (isPanelOpen && open !== shown) setShown(open)

  useEffect(() => () => clearTimeout(leaving.current), [])

  // Esc or a click anywhere else closes it. Share is on top of the slider, so it counts as part of it
  useEffect(() => {
    if (!open || isInMenu) return
    let from = null
    const press = (e) => { from = e.target.closest?.('.side-menu, .footer-share') ? null : [e.clientX, e.clientY] }
    const release = (e) => {
      if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < CLICK_PX) onPage(null)
      from = null
    }
    const key = (e) => {
      if (e.key === 'Escape' && e.target.tagName !== 'INPUT') onPage(null)
    }
    const listeners = { pointerdown: press, pointerup: release, keydown: key }
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener, true)
    return () => {
      for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener, true)
    }
  }, [open, isInMenu, onPage])

  const contents = {
    about: <About text={texts.about} />,
    data: <Data text={texts.data} auroraNote={auroraNote} />,
    layers: <Layers choices={choices} groups={groups} />,
  }

  const word = (id, isOpen, controls) => (
    <button
      key={id}
      type="button"
      className="side-word"
      aria-expanded={isOpen}
      aria-controls={controls}
      onClick={(e) => {
        onPage(open === id ? null : id)
        if (open === id) setIsOverLayers(false)
        letGo(e)
      }}
    >
      {PAGES[id]}
    </button>
  )

  const tabs = (
    <div className="menu-tabs">
      <div className="mode-toggle" role="tablist">
        <div className="mode-toggle-indicator" style={{ transform: `translateX(${Object.keys(PAGES).indexOf(open) * 100}%)` }} />
        {Object.entries(PAGES).map(([id, name]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className={`mode-toggle-btn ${open === id ? 'active' : ''}`}
            aria-selected={open === id}
            aria-controls={panelId}
            onClick={() => onPage(id)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  )

  const hover = (isOver) => (e) => {
    if (e.pointerType !== 'mouse') return
    clearTimeout(leaving.current)
    if (isOver) setIsOverLayers(true)
    else leaving.current = setTimeout(() => setIsOverLayers(false), LEAVE_MS)
  }

  return (
    <nav className={`side-menu ${isInMenu ? 'in-menu' : ''} ${isPanelOpen ? 'open' : ''}`} aria-label="About, data and layers">
      {isInMenu ? tabs : (
        <div className="side-words">
          {inPanel.map(id => word(id, open === id, panelId))}
          <div className={`side-layers ${areLayersOpen ? 'open' : ''}`} onPointerEnter={hover(true)} onPointerLeave={hover(false)}>
            {word('layers', areLayersOpen, layersId)}
            <div className="layers-glass" id={layersId} inert={!areLayersOpen}>
              <section className="side-page" aria-label={PAGES.layers}>{contents.layers}</section>
            </div>
          </div>
        </div>
      )}
      <div className="side-panel" id={panelId} inert={!isPanelOpen}>
        {inPanel.map(id => (
          <section key={id} className={`side-page side-${id} ${shown === id ? 'shown' : ''}`} aria-label={PAGES[id]} inert={shown !== id}>
            {contents[id]}
          </section>
        ))}
      </div>
    </nav>
  )
}
