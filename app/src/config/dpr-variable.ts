/**
 * DPRの表示。phase と precipType は降水強度のデータを読み、3つの区分に塗り分ける。
 * phase は雪の割合で雨・混相・雪に、precipType は対流性の割合で層状性・その他・対流性に分ける。
 * 別のZarrは持たず、降水強度のZarrに入っている割合の配列を使う。
 */
export type DprVariable = 'precipRate' | 'zFactorFinal' | 'phase' | 'precipType'
/** 3つの区分に塗り分ける表示 */
export type CategoryVariable = 'phase' | 'precipType'

export function parseDprVariable(value: string | null): DprVariable {
    return value === 'zFactorFinal' || value === 'phase' || value === 'precipType'
        ? value
        : 'precipRate'
}

export function isCategoryVariable(variable: DprVariable): variable is CategoryVariable {
    return variable === 'phase' || variable === 'precipType'
}

/** 読み込むZarrの名前。区分の表示は、降水強度のZarrを使う。 */
export function variableStore(variable: DprVariable) {
    return isCategoryVariable(variable) ? 'precipRate' : variable
}

export function manifestVariable(manifest: {
    valueEncoding?: string
    display?: string
}): DprVariable {
    if (manifest.display === 'phase' || manifest.display === 'precipType') return manifest.display
    return manifest.valueEncoding === 'linear-reflectivity' ? 'zFactorFinal' : 'precipRate'
}

/** 6区分の凡例、範囲のスライダー、描画の設定で同じ範囲を使う。雨と雪の表示も、降水強度で絞り込む。 */
export function dprRange(observedMax: number, variable: DprVariable) {
    const max = Math.max(60, Math.ceil(observedMax))
    return variable === 'zFactorFinal'
        ? {
              min: -10,
              max,
              stops: [-10, 10, 20, 30, 40, 50, max],
              unit: 'dBZ',
              label: 'レーダ反射強度',
              step: 0.1,
              digits: 1,
              pageStep: 5,
          }
        : {
              min: 0,
              max,
              stops: [0, 2, 5, 10, 20, 50, max],
              unit: 'mm/h',
              label: '降水強度',
              step: 0.1,
              digits: 1,
              pageStep: 5,
          }
}

/** 雨と雪の表示の色。雨・混相・雪の順。凡例の色見本も同じ色にする */
export const PHASE_COLORS = ['#3b82f6', '#c084fc', '#f1f5f9'] as const
/** 降水タイプの表示の色。層状性・その他・対流性の順 */
export const PRECIP_TYPE_COLORS = ['#38bdf8', '#94a3b8', '#f97316'] as const

/**
 * 区分の表示ごとの、割合の配列の名前と、割合0・0.5・1に当たる区分の名前と色。
 * order は凡例に並べる位置で、割合0・0.5・1の区分を左から何番目に置くか
 */
export const CATEGORIES = {
    phase: {
        fraction: 'solidFraction',
        labels: ['雨', 'みぞれ', '雪'],
        colors: PHASE_COLORS,
        order: [0, 1, 2],
    },
    precipType: {
        fraction: 'convectiveFraction',
        labels: ['層状性', 'その他', '対流性'],
        colors: PRECIP_TYPE_COLORS,
        // 層状性と対流性を並べ、その他を右端に置く
        order: [0, 2, 1],
    },
} as const satisfies Record<
    CategoryVariable,
    {
        fraction: 'solidFraction' | 'convectiveFraction'
        labels: readonly [string, string, string]
        colors: readonly [string, string, string]
        order: readonly [number, number, number]
    }
>

/** シェーダーへ渡す表示の種類の番号。0 = 降水強度、1 = 雨と雪、2 = 降水タイプ */
export function displayIndex(settings: { phase?: boolean; precipType?: boolean }) {
    return settings.precipType ? 2 : settings.phase ? 1 : 0
}

/** 雨・混相・雪のそれぞれを描くかどうかを、シェーダーへ渡す1と0で表す。指定がなければすべて描く。 */
export function phaseVisibleValues(settings: {
    phaseVisible?: [boolean, boolean, boolean]
}): [number, number, number] {
    const [rain, mixed, snow] = settings.phaseVisible ?? [true, true, true]
    return [Number(rain), Number(mixed), Number(snow)]
}
