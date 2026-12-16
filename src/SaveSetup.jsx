import React, { useCallback, useEffect, useRef, useState } from 'react'
import styles from './wizard/Wizard.module.css'

export default function SaveSetup({ session, disabled, onSaved }) {
  const dialog = useRef(null)
  const [title, rename] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(null)
  const [presented, setPresented] = useState(false)
  const open = useCallback(() => {
    if (busy || disabled || dialog.current.open) return
    setError('')
    rename(session.name || 'Setup')
    setPresented(true)
    dialog.current.showModal()
    requestAnimationFrame(() => dialog.current?.querySelector('input').select())
  }, [busy, disabled, session.name])
  useEffect(() => {
    window.electronAPI?.setSaveEnabled?.(!disabled && !busy && !presented)
    return () => window.electronAPI?.setSaveEnabled?.(false)
  }, [disabled, busy, presented])
  useEffect(() => {
    const off = window.electronAPI?.onSaveSetup?.(open)
    const key = e => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return
      e.preventDefault()
      if (!e.repeat) open()
    }
    window.addEventListener('keydown', key)
    return () => { off?.(); window.removeEventListener('keydown', key) }
  }, [open])

  const save = async e => {
    e.preventDefault()
    const name = title.trim().normalize('NFC')
    if (!name || busy) return
    setBusy(true)
    setError('')
    try {
      const list = await window.electronAPI.profileList()
      if (!list?.success) throw Error('Could not check saved setups. Try again.')
      const overwrite = list.profiles.some(p => p.normalize('NFC').toLowerCase() === name.toLowerCase())
      if (overwrite && !window.confirm('Replace the saved setup “' + name + '”?')) return
      const result = await window.electronAPI.profileSave({ name, overwrite, data: { session } })
      if (!result?.success) throw Error(result?.error || 'Setup was not saved.')
      setSaved(session)
      dialog.current.close()
    } catch (e) { setError(e.message) }
    finally { setBusy(false); onSaved?.() }
  }
  return (
    <>
      {saved === session && <span role="status">Saved</span>}
      <button className={styles.btnSecondary} disabled={disabled || busy} onClick={open}
        title="Save Setup (⌘S)" aria-keyshortcuts="Meta+S">Save Setup…</button>
      <dialog ref={dialog} className={styles.save} aria-labelledby="save-heading"
        onClose={() => setPresented(false)} onCancel={event => { if (busy) event.preventDefault() }}>
        <form onSubmit={save}>
          <h2 id="save-heading">Save Setup</h2>
          <label htmlFor="filename" className={styles.label}>Setup name</label>
          <input id="filename" className={styles.input} maxLength={80} value={title}
            disabled={busy} onChange={event => rename(event.target.value)} />
          {error && <p role="alert">{error}</p>}
          <div>
            <button type="button" className={styles.btnSecondary} disabled={busy} onClick={() => dialog.current.close()}>Cancel</button>
            <button className={styles.btnPrimary} disabled={busy || !title.trim()}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}
