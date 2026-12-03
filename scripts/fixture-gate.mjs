// Pure check for the generated-fixture preview block. The import script's exit
// code is whatever that script already does. This function only says whether
// that result is the expected block.
export function blockedPreviewMet({ status, log, pass, failureShot, before, after }) {
  const named = typeof log === "string" && log.includes("Enter a bonus for experience");
  const noNewActor = Array.isArray(before) && Array.isArray(after)
    && after.every(actor => before.some(existing => existing.id === actor.id));
  return status === 1 && pass === false && failureShot === true && named && noNewActor;
}
