import { globeBounds, globePosition } from './globe-coordinates'
import { mercatorX, mercatorY, metersToMercator } from './map-coordinates'
import type { GridBounds } from '../clipping/volume-clipping'

export type MapProjection = 'vertical-perspective' | 'mercator'

export function projectedPosition(
    projection: MapProjection,
    longitude: number,
    latitude: number,
    altitude = 0,
): [number, number, number] {
    return projection === 'mercator'
        ? [mercatorX(longitude), mercatorY(latitude), altitude * metersToMercator(latitude)]
        : globePosition(longitude, latitude, altitude)
}

export function projectedBounds(
    projection: MapProjection,
    bounds: GridBounds,
    exaggeration: number,
) {
    if (projection !== 'mercator') return globeBounds(bounds, exaggeration)
    const latitudes = [bounds.south, bounds.north]
    if (bounds.south < 0 && bounds.north > 0) latitudes.push(0)
    const heights = latitudes.flatMap((lat) =>
        [bounds.minHeight, bounds.maxHeight].map(
            (height) => height * exaggeration * metersToMercator(lat),
        ),
    )
    return {
        min: [mercatorX(bounds.west), mercatorY(bounds.north), Math.min(...heights)],
        max: [mercatorX(bounds.east), mercatorY(bounds.south), Math.max(...heights)],
    }
}
