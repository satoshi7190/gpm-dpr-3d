# gpm-dpr-3d

GPM DPRの観測データを変換し、降水の立体構造をブラウザで表示するプロジェクトです。

> Interactive 3D visualization of precipitation observed by the GPM Dual-frequency Precipitation Radar (DPR), built with MapLibre GL JS, Three.js and Zarr.

![2022年台風11号を捉えたGPM DPRの降水強度を、台湾の東の海上に立体で表示した画像](app/public/ogp.png)

- デモ：<https://satoshi7190.github.io/gpm-dpr-3d/>
- Webアプリ：[app/](app/README.md)
- データ変換：[python/](python/)
- 使用データの取得元と元ファイル名：[DATA_SOURCES.md](DATA_SOURCES.md)

## 構成

```text
app/                     # Webアプリ。Vite・MapLibre GL JS・Three.js
  public/data/           # 配信するZarr・PMTiles
data/
  raw/                   # 元データ。Git管理対象外
    dpr/{YYYYMMDD}/      # DPRの.h5
    gsmap/{YYYYMMDD}/    # GSMaPの.h5
    mergir/{YYYYMMDD}/   # 赤外雲画像の.nc4
python/                  # データ変換。uvで管理
  scripts/               # 配信データへの変換スクリプト
  tests/                 # 変換処理のテスト
```

## データの変換

Pythonの環境は[uv](https://docs.astral.sh/uv/)で管理しています。コマンドは `python/` で実行します。

DPRの元データはG-Portalの **GPM → DPR → LEVEL2 → DPR L2 降水量** から取得し、`data/raw/dpr/{YYYYMMDD}/` に置きます。

```sh
cd python

# DPRの降水強度をZarrに変換する。--variable には precipRate か zFactorFinal を指定する
uv run python scripts/gpm_orbit_to_voxels.py ../data/raw/dpr/20220903/GPMCOR_DPR_2209032142_2315_048385_L2S_DD2_07A.h5 \
  --variable precipRate --output ../app/public/data/hinnamnor-20220903/precipRate.zarr

# GSMaPの全球降水と赤外雲画像をPMTilesに変換する
uv run python scripts/gsmap_to_tiles.py ../data/raw/gsmap/20220903 --output ../app/public/data/hinnamnor-20220903/gsmap
uv run python scripts/merg_to_tiles.py ../data/raw/mergir/20220903 --output ../app/public/data/hinnamnor-20220903/mergir

# 雲の立体表示に使う、全球の雲頂の高さをZarrに変換する。--index はファイルの中の時刻の番号で、1を指定すると30分の時刻になる
uv run python scripts/merg_to_cloud_relief.py ../data/raw/mergir/20220903/merg_2022090322_4km-pixel.nc4 \
  --index 1 --output ../app/public/data/hinnamnor-20220903/cloud-relief.zarr
```

各スクリプトの引数は `--help` で確認できます。

## テスト

```sh
cd python
uv run python -m unittest discover -s tests -t .
```

## 参照資料

- [JAXA GPM DPR L2 プロダクトフォーマット](https://www.eorc.jaxa.jp/GPM/doc/product/format/en/03.GPM_DPR_L2_L3_Product_Format_Documentation_E.pdf)
- [JAXA DPR L2 ATBD](https://www.eorc.jaxa.jp/GPM/doc/algorithm/ATBD_DPR_L2.pdf)

## ライセンス

ソースコードは [MIT License](LICENSE) で公開しています。

`app/public/data/` の観測データと地図データ、`app/public/fonts/` のフォントは対象外です。それぞれの提供元の利用条件に従ってください。データの提供元は [DATA_SOURCES.md](DATA_SOURCES.md) にまとめています。
