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
