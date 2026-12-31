// How much of the living city a machine is asked to carry. ?q=low is for weak GPUs; everything else about the view is the same.
// Pedestrians are few in every tier on purpose, not for frame time (ADR-0024): these are the most about at once, along the
// Demo Corridor, and a third of that elsewhere.
const PROFILES = {
  low: { cars: 900, pedestrians: 120, streetRange: 0.55, smallFurniture: false },
  high: { cars: 3000, pedestrians: 240, streetRange: 1, smallFurniture: true },
  ultra: { cars: 4200, pedestrians: 300, streetRange: 1.3, smallFurniture: true },
}

export const qualityProfile = q => PROFILES[q] ?? PROFILES.high
