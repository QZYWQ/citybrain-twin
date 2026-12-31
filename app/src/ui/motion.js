// Boot layout and reduced-motion URL entry. Callers pass the width and the preference; this file does not read the window.

export function dockOpensOnBoot (innerWidth, { tour = false, roam = false, guided = false, reduced = false } = {}) {
  if (tour || guided) return false
  return roam && reduced
}

const URL_KINDS = new Set(['tour', 'roam', 'guided'])

export function urlAutoStart ({ kind, reduced, explicit = false }) {
  if (!URL_KINDS.has(kind)) return null
  if (explicit) return 'run'
  if (reduced) return 'paused'
  return 'run'
}

export function applyBoot ({ innerWidth, tour = false, roam = false, guided = false, reduced = false }) {
  const kind = tour ? 'tour' : roam ? 'roam' : guided ? 'guided' : null
  return {
    dockOpen: dockOpensOnBoot(innerWidth, { tour, roam, guided, reduced }),
    kind,
    start: kind ? urlAutoStart({ kind, reduced, explicit: false }) : null,
  }
}

export function closeRoamDock (roam, { stopRoute, drawRoute }) {
  const moving = roam.state !== 'idle'
  roam.open = false
  if (moving) stopRoute()
  else drawRoute()
}

export function bootEffects (boot) {
  if (boot.start === 'run' && boot.kind === 'tour') return ['playTour']
  if (boot.start === 'run' && boot.kind === 'roam') return ['playRoute']
  if (boot.start === 'run' && boot.kind === 'guided') return ['startGuided']
  if (boot.start === 'paused' && boot.kind === 'tour') return ['holdTour']
  if (boot.start === 'paused' && boot.kind === 'roam') return ['playRoute', 'pauseRoute']
  if (boot.start === 'paused' && boot.kind === 'guided') return ['holdGuided']
  return []
}
