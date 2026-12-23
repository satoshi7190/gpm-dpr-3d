export const mercatorX = (longitude: number) => (longitude + 180) / 360
export const mercatorY = (latitude: number) =>
    (1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2
export const metersToMercator = (latitude: number) =>
    1 / (2 * Math.PI * 6371008.8 * Math.cos((latitude * Math.PI) / 180))
