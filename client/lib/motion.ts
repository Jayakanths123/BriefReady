export const spring = {
  snappy: { type: 'spring' as const, stiffness: 400, damping: 30 },
  smooth: { type: 'spring' as const, stiffness: 170, damping: 26 },
  gentle: { type: 'spring' as const, stiffness: 120, damping: 20 },
}
export const ease = { standard: [0.28, 0.11, 0.32, 1] as const, out: [0.28, 0.11, 0.32, 1] as const }
export const dur = { micro: 0.12, base: 0.32, emphasized: 0.6 }
export const stagger = 0.06
