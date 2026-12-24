import type { FontFacesSpecification, MLFontFace, StyleSpecification } from 'maplibre-gl'
import styleJSON from '../map-styles/place-labels.json?raw'
import fontFacesJSON from '../map-styles/map-font-faces.json?raw'

export function createPlaceLabels() {
    const style = JSON.parse(styleJSON) as StyleSpecification
    return {
        sources: style.sources,
        layers: style.layers,
        // 地図の文字は、同梱したNoto Sans CJK JP Lightを文字の範囲ごとに読み込んで描く
        fontFaces: Object.fromEntries(
            Object.entries(JSON.parse(fontFacesJSON) as Record<string, MLFontFace[]>).map(
                ([name, faces]) => [
                    name,
                    faces.map((face) => ({
                        ...face,
                        url: new URL(face.url, document.baseURI).href,
                        // よく使う文字のファイルは、たくさんの区間をカンマ区切りの1つの文字列で持っている
                        'unicode-range': face['unicode-range']?.flatMap((range) =>
                            range.split(','),
                        ),
                    })),
                ],
            ),
        ) satisfies FontFacesSpecification,
    }
}
