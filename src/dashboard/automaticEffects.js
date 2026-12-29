// Display permissions, independent of the current flash/strobe exposure.
// Manual Drop still takes its own path through the engine.
export function automaticEffects(stage, detection, disabled, hasStrobe) {
  const performance = stage.performance
  const allowed = detection && performance.type !== 'band' && performance.night?.[stage.phase]?.effects !== false
  return {
    flash: Boolean(allowed && !performance.noFlash && !disabled.hit),
    strobe: Boolean(allowed && hasStrobe && !performance.noStrobe && !disabled.strobe),
  }
}

/** One line beside ARM: what the desk gets the moment output goes live. */
export function armSummary(stage, automatic, look) {
  const { night, trims } = stage.performance
  const trimmed = Object.entries(trims ?? {}).filter(([, value]) => value !== 50).map(([key, value]) => key + ' ' + value)
  return [
    stage.blackout ? 'Blackout' : stage.white ? 'All White' : look || 'No look yet',
    stage.lockedGenre && 'genre locked', stage.hold && 'look held', stage.frozen && 'input frozen',
    stage.phase == null ? 'no night phase' : 'phase ' + night?.[stage.phase]?.name,
    'auto flash ' + (automatic.flash ? 'on' : 'off'), 'auto strobe ' + (automatic.strobe ? 'on' : 'off'),
    trimmed.length ? 'trims ' + trimmed.join(', ') : 'trims neutral',
  ].filter(Boolean).join(' · ')
}
