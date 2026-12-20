import React from 'react'
import { GENRES } from '../ma3/commands.js'
import { getProfile } from '../profiles/genreProfiles.js'
import { wadaLabel } from '../profiles/wada.js'
import PlaybackDetails from './PlaybackDetails.jsx'
import styles from './WadaPlayback.module.css'

export default function WadaPlayback({slots, choice, disabled, choose}) {
  const title = 'Wada palette'
  const label = title + ' · ' + (choice ? wadaLabel(slots[choice].number) : 'Follow song')
  return <PlaybackDetails title={title} label={label} disabled={disabled}>
    <div className={styles.grid}>
      <button className={styles.follow} disabled={disabled} aria-pressed={!choice}
        onClick={()=>choose(null)}>Follow song</button>
      {GENRES.map(genre => {
        const name = getProfile(genre).label
        return <React.Fragment key={genre}>
          <span>{name}</span>
          {[1,2,3].map(n=>{
            const id = genre + '-' + n
            const row = slots[id]
            return <button key={id} disabled={disabled} aria-pressed={choice===id}
              aria-label={name+' '+n+' · '+wadaLabel(row.number)} onClick={()=>choose(id)}>
              <span aria-hidden="true">{row.colors.map(({h,s,l},i)=>
                <i key={i} style={{background:'hsl('+h+' '+s+'% '+l+'%)'}}/>)}</span>
              {String(row.number).padStart(3,'0')}
            </button>
          })}
        </React.Fragment>
      })}
    </div>
  </PlaybackDetails>
}
