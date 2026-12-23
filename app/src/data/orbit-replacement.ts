import type { DetailLevel, OrbitData, OrbitManifest } from './orbit-data'

function geometry(manifest: OrbitManifest) {
    return JSON.stringify({
        source: manifest.source,
        levels: manifest.levels,
        maxHeight: manifest.maxHeight,
        center: manifest.center,
        track: manifest.track,
        swaths: manifest.swaths,
        time: manifest.time,
        tiles: manifest.tiles.map(({ id, bounds }) => ({ id, bounds })),
    })
}

/** 同じ観測軌道の別変数を先読みする。読み込みが成功するまで、表示中のデータは変えない。 */
export async function prepareOrbitReplacement(
    current: OrbitData,
    next: OrbitData,
    regions: { tile: { id: string }; level: DetailLevel }[],
    signal: AbortSignal,
) {
    signal.throwIfAborted()
    if (geometry(current.manifest) !== geometry(next.manifest))
        throw new Error('観測範囲が異なるため、このデータには切り替えられません。')
    const tiles = new Map(next.manifest.tiles.map((tile) => [tile.id, tile]))
    const jobs = regions.map(({ tile, level }) => ({ tile: tiles.get(tile.id)!, level }))
    const ready = new Array<{
        tile: OrbitManifest['tiles'][number]
        level: DetailLevel
        values: Float32Array
    }>(jobs.length)
    let cursor = 0
    await Promise.all(
        Array.from({ length: Math.min(3, jobs.length) }, async () => {
            while (cursor < jobs.length) {
                signal.throwIfAborted()
                const index = cursor++
                const { tile, level } = jobs[index]!
                const values = await next.readTile(tile, level, signal)
                signal.throwIfAborted()
                ready[index] = { tile, level, values }
            }
        }),
    )
    return ready
}
