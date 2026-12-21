/** The nominated input on this Mac: by id, else by name after a new Mac or a cleared profile. */
export const findBackup = (choice, devices, primaryId) => {
  const inputs = devices.filter(d => d.deviceId && d.deviceId !== primaryId)
  return choice ? inputs.find(d => d.deviceId === choice.id) || inputs.find(d => d.label && d.label === choice.label) || null : null
}

/**
 * Decides when the backup may take over and when to go back. Only an input that was running can be
 * replaced: a first start that fails is the operator's to fix. The backup starts after the loss and one
 * failed reconnect. Going back needs clean checks in a row, twice as many after every return.
 */
export function createBackupPlan() {
  let ran = false, failures = 0, good = 0, returns = 0, active = false
  return {
    active: () => active,
    canUse: () => ran,
    reset() { ran = active = false; failures = good = returns = 0 },
    started(backup) {
      active = backup
      good = 0
      if (!backup) { ran = true; failures = 0 }
    },
    failed(backup) { failures = backup ? 0 : failures + 1; active = false },
    due: () => ran && failures >= 2,
    checked(ok) {
      good = ok ? good + 1 : 0
      if (good < Math.min(16, 2 * 2 ** returns)) return false
      returns++
      return true
    },
  }
}
