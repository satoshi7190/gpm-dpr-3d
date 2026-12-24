import { variableStore } from './dpr-variable'
import type { DprVariable } from './dpr-variable'
import type { OrbitData } from '../data/orbit-data'

interface ObservationSceneConfig {
    label: string
    date: string
    icon: 'typhoon' | 'rain' | 'thunder' | 'snow'
    camera: { center: [number, number]; zoom: number; bearing: number; pitch: number }
    note: string
    gsmapPath: string
    // 表示の中心をDPRが通過した時刻。GSMaPの時間帯を選ぶのと、切り替え中の日時の表示に使う
    gsmapTime: string
    // 赤外雲画像が無い事例は省く
    cloudPath?: string
    cloudTime?: string
    // 雲の立体表示に使う、全球の雲頂の高さのZarr
    cloudReliefPath?: string
    // ERA5の風。データが無い事例は省く
    windPath?: string
}

/** 事例を表示するときのズーム。降水の大きさを見比べられるよう、全事例で揃える */
const SCENE_ZOOM = 6.5

// 日時は日本時間。帯には名前と日時を出し、iconを背景に敷く
const scenes = {
    'fuji-20230602': {
        label: '梅雨前線・静岡',
        date: '2023年6月2日 13:27頃',
        icon: 'rain',
        camera: {
            center: [141.257, 36.271] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: -21.6,
            pitch: 52,
        },
        note: '台風2号が梅雨前線を刺激し、静岡県で線状降水帯が続いた日に、衛星が富士山の真上を通ったときの観測です。',
        gsmapPath: 'data/fuji-20230602/gsmap/',
        gsmapTime: '2023-06-02T04:26:00Z',
        cloudPath: 'data/fuji-20230602/mergir/',
        cloudTime: '2023-06-02T04:30:00Z',
        cloudReliefPath: 'data/fuji-20230602/cloud-relief.zarr/',
        windPath: 'data/fuji-20230602/wind/',
    },
    'hinnamnor-20220903': {
        label: '台風11号・先島諸島',
        date: '2022年9月4日 07:45頃',
        icon: 'typhoon',
        camera: {
            center: [124.751, 25.335] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: -83.5,
            pitch: 42,
        },
        note: '先島諸島付近の台風11号ヒンナムノーの目と、それを囲む降水を捉えた観測です。',
        gsmapPath: 'data/hinnamnor-20220903/gsmap/',
        gsmapTime: '2022-09-03T22:45:00Z',
        cloudPath: 'data/hinnamnor-20220903/mergir/',
        cloudTime: '2022-09-03T22:30:00Z',
        cloudReliefPath: 'data/hinnamnor-20220903/cloud-relief.zarr/',
        windPath: 'data/hinnamnor-20220903/wind/',
    },
    'ida-20210829': {
        label: 'ハリケーン・ルイジアナ',
        date: '2021年8月30日 00:13頃',
        icon: 'typhoon',
        camera: {
            center: [-90.471, 28.664] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: 79.7,
            pitch: 50,
        },
        note: 'ルイジアナ州への上陸直前に、ハリケーン・アイダの目と、それを囲む降水を捉えた観測です。',
        gsmapPath: 'data/ida-20210829/gsmap/',
        gsmapTime: '2021-08-29T15:13:00Z',
        cloudPath: 'data/ida-20210829/mergir/',
        cloudTime: '2021-08-29T15:00:00Z',
        cloudReliefPath: 'data/ida-20210829/cloud-relief.zarr/',
        windPath: 'data/ida-20210829/wind/',
    },
    'kyushu-20200705': {
        label: '7月豪雨・九州',
        date: '2020年7月5日 12:40頃',
        icon: 'rain',
        camera: {
            center: [129.228, 30.672] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: -38.2,
            pitch: 47,
        },
        note: '梅雨前線に伴う降水帯の観測です。',
        gsmapPath: 'data/kyushu-20200705/gsmap/',
        gsmapTime: '2020-07-05T03:40:00Z',
        cloudPath: 'data/kyushu-20200705/mergir/',
        cloudTime: '2020-07-05T03:30:00Z',
        cloudReliefPath: 'data/kyushu-20200705/cloud-relief.zarr/',
        windPath: 'data/kyushu-20200705/wind/',
    },
    'arkansas-20180224': {
        label: '雷雨・アメリカ中南部',
        date: '2018年2月25日 01:10頃',
        icon: 'thunder',
        camera: {
            center: [-94.901, 34.492] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: 20.7,
            pitch: 58,
        },
        note: 'オクラホマ州東部からアーカンソー州西部で、雲頂が高さ12 kmを超える雷雨の列を捉えた観測です。',
        gsmapPath: 'data/arkansas-20180224/gsmap/',
        gsmapTime: '2018-02-24T16:10:00Z',
        cloudPath: 'data/arkansas-20180224/mergir/',
        cloudTime: '2018-02-24T16:00:00Z',
        cloudReliefPath: 'data/arkansas-20180224/cloud-relief.zarr/',
        windPath: 'data/arkansas-20180224/wind/',
    },
    'blizzard-20160123': {
        label: '冬の嵐・アメリカ北東部',
        date: '2016年1月23日 21:39頃',
        icon: 'snow',
        camera: {
            center: [-72.452, 39.205] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: -18.6,
            pitch: 55,
        },
        note: 'ニュージャージー州の沖合で、陸側の雪と沖合の雨の境目を捉えた観測です。',
        gsmapPath: 'data/blizzard-20160123/gsmap/',
        gsmapTime: '2016-01-23T12:39:00Z',
        cloudPath: 'data/blizzard-20160123/mergir/',
        cloudTime: '2016-01-23T12:30:00Z',
        cloudReliefPath: 'data/blizzard-20160123/cloud-relief.zarr/',
        windPath: 'data/blizzard-20160123/wind/',
    },
    'japansea-20141202': {
        label: '筋状の雪雲・日本海',
        date: '2014年12月2日 18:54頃',
        icon: 'snow',
        // 筋が西北西から東南東へ並ぶので、南から見下ろす
        camera: {
            center: [134.663, 36.902] as [number, number],
            zoom: SCENE_ZOOM,
            bearing: 10.2,
            pitch: 56,
        },
        note: '冬型の気圧配置で、日本海の上に筋状に並んだ雪雲を捉えた観測です。',
        gsmapPath: 'data/japansea-20141202/gsmap/',
        gsmapTime: '2014-12-02T09:54:00Z',
        cloudPath: 'data/japansea-20141202/mergir/',
        cloudTime: '2014-12-02T09:30:00Z',
        cloudReliefPath: 'data/japansea-20141202/cloud-relief.zarr/',
        windPath: 'data/japansea-20141202/wind/',
    },
} satisfies Record<string, ObservationSceneConfig>

export type ObservationScene = keyof typeof scenes

export const observationScenes: Record<ObservationScene, ObservationSceneConfig> = scenes

/** スマホ版では画面が狭く降水の一部しか入らないので、PC版よりこのズームの分だけ引いて見せる */
const MOBILE_ZOOM_OUT = 1
// スマホ版の配置に切り替わる幅。mobile-layout.ts と同じ。
// このファイルはWorkerからも読み、そこには matchMedia が無いので、読み込んだだけでは調べない
const MOBILE_QUERY = '(max-width: 639px)'

/** 事例を表示するときのカメラ。画面の幅に合わせてズームを決める */
export function sceneCamera(scene: ObservationScene) {
    const { camera } = observationScenes[scene]
    return matchMedia(MOBILE_QUERY).matches
        ? { ...camera, zoom: camera.zoom - MOBILE_ZOOM_OUT }
        : camera
}

/** URLで事例を指定しないときに表示する観測事例。 */
export const defaultObservationScene: ObservationScene = 'hinnamnor-20220903'

export function parseObservationScene(value: string | null): ObservationScene {
    return value && Object.hasOwn(observationScenes, value)
        ? (value as ObservationScene)
        : defaultObservationScene
}

export function sceneStorePath(scene: ObservationScene, variable: DprVariable) {
    return `data/${scene}/${variableStore(variable)}.zarr/`
}

/** 移動先の周りを先読みし、読み込みに失敗したときは元の観測を残す。 */
export async function prepareSceneData(
    data: OrbitData,
    scene: ObservationScene,
    signal: AbortSignal,
): Promise<OrbitData> {
    const [lon, lat] = observationScenes[scene].camera.center
    const tiles = data.manifest.tiles.filter(
        ({ bounds: b }) =>
            b.east >= lon - 5 && b.west <= lon + 5 && b.north >= lat - 5 && b.south <= lat + 5,
    )
    const jobs = tiles.flatMap((tile) =>
        (['overview', 'detail'] as const).map((level) => ({ tile, level })),
    )
    const ready = new Map<string, Float32Array>()
    let cursor = 0
    await Promise.all(
        Array.from({ length: Math.min(3, jobs.length) }, async () => {
            while (cursor < jobs.length) {
                signal.throwIfAborted()
                const { tile, level } = jobs[cursor++]!
                const values = await data.readTile(tile, level, signal)
                signal.throwIfAborted()
                ready.set(`${tile.id}/${level}`, values)
            }
        }),
    )
    signal.throwIfAborted()
    return {
        manifest: data.manifest,
        async readTile(tile, level, requestSignal) {
            requestSignal.throwIfAborted()
            const key = `${tile.id}/${level}`
            const values = ready.get(key)
            if (!values) return data.readTile(tile, level, requestSignal)
            ready.delete(key)
            return values
        },
    }
}
