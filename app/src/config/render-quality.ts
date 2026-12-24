/** 指で操作する端末か。GPUが非力で画素密度が高いので描画を軽くし、地図の操作はMapLibreの標準に任せる */
export const TOUCH_DEVICE = matchMedia('(hover: none) and (pointer: coarse)').matches

/**
 * 端末に合わせた描画の細かさ。
 * - pixelRatio: 地図のキャンバスの、CSSの1pxあたりの画素数。降水は画素ごとに計算するので、2乗で効く
 * - stepScale: 降水の中を進む1歩の長さ。格子の大きさに対する割合で、大きいほど軽く粗い
 * - maxSteps: 1画素で進む歩数の上限
 *   どちらも still は止まっているとき、moving は動かしているとき、flying は事例の切り替えで飛んでいるとき
 * - cloudReliefInFlight: 事例の切り替えで飛んでいる間も、雲の立体表示を描くか
 * - outlineGlow: 切り抜きの線のにじみ。画面全体のフィルターが毎フレームかかる
 * - outlineFrameMs: 切り抜きの線を動かす間隔の下限
 */
export const RENDER_QUALITY = TOUCH_DEVICE
    ? {
          pixelRatio: Math.min(devicePixelRatio, 1.5),
          stepScale: { still: 0.7, moving: 1.3, flying: 2 },
          maxSteps: { still: 384, moving: 192, flying: 96 },
          cloudReliefInFlight: false,
          outlineGlow: false,
          outlineFrameMs: 32,
      }
    : {
          pixelRatio: undefined,
          // 飛んでいる間は降水が画面いっぱいに映り、高解像度の画面では重いので、動かすときより粗くする
          stepScale: { still: 0.45, moving: 0.9, flying: 2 },
          maxSteps: { still: 768, moving: 384, flying: 128 },
          cloudReliefInFlight: true,
          outlineGlow: true,
          // 地図の描画と同じ画面更新の中で、線をもう一度描かない
          outlineFrameMs: 8,
      }
