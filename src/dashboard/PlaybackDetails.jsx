import React, { useEffect, useId, useRef, useState } from 'react'
import { Icon } from '../WorkspaceBar.jsx'
import styles from './Dashboard.module.css'

// A non-modal inspector leaves the output controls and takeover button available.
export default function PlaybackDetails({ title, label = title, disabled, children }) {
  const panel = useRef(null)
  const trigger = useRef(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const element = panel.current
    const update = () => setOpen(element.matches(':popover-open'))
    const leave=e=>{
      if(element.matches(':popover-open') && !element.contains(e.target) && e.target!==trigger.current) element.hidePopover()
    }
    document.addEventListener('focusin',leave)
    element.addEventListener('toggle', update)
    return () => {document.removeEventListener('focusin',leave);element.removeEventListener('toggle', update)}
  }, [])
  useEffect(() => {
    if (disabled) panel.current.hidePopover()
  }, [disabled])
  return <>
    <button className={styles.detailButton} ref={trigger} disabled={disabled}
      aria-expanded={open} aria-controls={id} popovertarget={id}>
      {label}<Icon name="right" size={14} />
    </button>
    <div popover="auto" id={id} ref={panel} role="region" aria-label={title} className={styles.details}>
      <div className={styles.detailHead}>
        <h3>{title}</h3>
        <button className={styles.btnSmall} onClick={() => {
          panel.current.hidePopover()
          trigger.current.focus()
        }}>Done</button>
      </div>
      {children}
    </div>
  </>
}
