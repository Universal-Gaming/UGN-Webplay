// Original UGN render-only adapter. Native Mineflayer remains responsible for
// game physics; remote animation reads the server-updated entity velocity.
type TrackedEntity = { id: number, velocity?: { x?: number, z?: number } }
type TrackingEntry = { tracking: boolean, info: { readonly avgVel: { x: number, z: number } } }

export function createRenderEntityTracker() {
  const trackingData: Record<string, TrackingEntry> = Object.create(null)
  return {
    trackingData,
    trackEntity(entity: TrackedEntity) {
      trackingData[String(entity.id)] = {
        tracking: true,
        info: { get avgVel() {
          const x = entity.velocity?.x, z = entity.velocity?.z
          return { x: typeof x === 'number' && Number.isFinite(x) ? x : 0, z: typeof z === 'number' && Number.isFinite(z) ? z : 0 }
        } },
      }
    },
    stopTrackingEntity(entity: TrackedEntity) { delete trackingData[String(entity.id)] },
  }
}
