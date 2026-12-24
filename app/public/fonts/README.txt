noto-sans-cjk-jp-light

Noto Sans CJK JP Light（SIL Open Font License 1.1）を、32個のwoff2へ分けたもの。
地名によく使う文字は common-regions.woff2 と common-towns.woff2 にまとめ、残りは文字コード順に30個へ分けている。
日本語の字形を既定にし、中国語の簡体字や韓国語のハングルも収録している。
地図のラベルに使い、MapLibreのfont-facesで画面に出る文字を含むファイルだけを読み込む。
ライセンス文は noto-sans-cjk-jp-light/LICENSE.txt。
変換は python/scripts/noto_sans_cjk_jp_light.py で行い、範囲の定義は app/src/map-styles/map-font-faces.json に出力する。
