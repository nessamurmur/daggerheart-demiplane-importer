// Pure check for the generated-fixture preview block. The import script's exit
// code is whatever that script already does. This function only says whether
// that result is the expected block.
function sameActorIds(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return false;
  const ids = new Set(before.map(actor => actor.id));
  return ids.size === before.length && after.every(actor => ids.has(actor.id));
}

export function blockedPreviewMet({ status, log, pass, failureShot, before, after }) {
  const named = typeof log === "string" && log.includes("Enter a bonus for experience “Campfire stories”");
  return status === 1 && pass === false && failureShot === true && named && sameActorIds(before, after);
}
