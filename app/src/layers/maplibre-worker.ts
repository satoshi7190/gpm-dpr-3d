import { setWorkerUrl } from 'maplibre-gl'
import workerURL from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

// バンドル後の相対URLの推測に頼らないよう、GeoJSON用のWorkerも静的ファイルとして配信する。
setWorkerUrl(workerURL)
