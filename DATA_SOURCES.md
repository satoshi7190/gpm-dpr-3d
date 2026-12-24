# データ参照元

Web表示に使っているデータの取得元をまとめています。日時はすべてUTCです。

## GPM DPR：降水の立体構造

- 配布元：[JAXA G-Portal](https://gportal.jaxa.jp/)。GPM → DPR → LEVEL2 → DPR L2 降水量。データセットIDは`12002002`
- プロダクト：二周波DPR Level 2標準プロダクト、07A
- 取得方法：CSW検索とSFTP
- 変数の定義：[DPR V07A ATBD](https://gpm.nasa.gov/sites/default/files/2022-06/ATBD_DPR_V07A.pdf)
- 変換処理：[gpm_orbit_to_voxels.py](python/scripts/gpm_orbit_to_voxels.py)
- 配信先：`app/public/data/{事例}/{precipRate,zFactorFinal}.zarr/`

| 表示       | 使用変数                                                                                |
| ---------- | --------------------------------------------------------------------------------------- |
| 降水強度   | `FS/SLV/precipRate`（mm/h）                                                             |
| 反射強度   | `FS/SLV/zFactorFinal[..., 0]`（Ku帯、dBZ）。線形Zに変換してから集約                     |
| 雨と雪     | `FS/DSD/phase` の百の位。雪を1、混相を0.5、雨を0として、格子ごとに平均した雪の割合      |
| 降水タイプ | `FS/CSF/typePrecip` の千万の位。対流性を1、その他を0.5、層状性を0として、格子ごとに平均 |

| 事例                   | `scene`              | 表示の中心をDPRが通過した時刻 | 元ファイル                                         | 観測事例の紹介                                                                                                                             |
| ---------------------- | -------------------- | ----------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 梅雨前線・静岡         | `fuji-20230602`      | 2023-06-02 04:26              | `GPMCOR_DPR_2306020353_0526_052606_L2S_DD2_07A.h5` |                                                                                                                                            |
| 台風11号・先島諸島     | `hinnamnor-20220903` | 2022-09-03 22:44              | `GPMCOR_DPR_2209032142_2315_048385_L2S_DD2_07A.h5` | [JAXA・台風第11号の観測](https://earth.jaxa.jp/ja/earthview/2022/10/21/7342/index.html)                                                    |
| ハリケーン・ルイジアナ | `ida-20210829`       | 2021-08-29 15:13              | `GPMCOR_DPR_2108291441_1614_042624_L2S_DD2_07A.h5` | [NASA SVS・Hurricane Ida's Eye](https://svs.gsfc.nasa.gov/4933)                                                                            |
| 7月豪雨・九州          | `kyushu-20200705`    | 2020-07-05 03:40              | `GPMCOR_DPR_2007050307_0440_036083_L2S_DD2_07A.h5` | [JAXA・九州地方の線状降水帯の観測](https://earth.jaxa.jp/ja/earthview/2020/07/07/2958/)                                                    |
| 雷雨・アメリカ中南部   | `arkansas-20180224`  | 2018-02-24 16:10              | `GPMCOR_DPR_1802241510_1643_022682_L2S_DD2_07A.h5` | [NASA GPM・Severe Midwest Storms Probed By GPM Satellite](https://gpm.nasa.gov/extreme-weather/severe-midwest-storms-probed-gpm-satellite) |
| 冬の嵐・アメリカ北東部 | `blizzard-20160123`  | 2016-01-23 12:39              | `GPMCOR_DPR_1601231203_1336_010811_L2S_DD2_07A.h5` | [NASA GPM・Storm Brings Heavy Precip. to Northeast](https://gpm.nasa.gov/applications/weather/storm-brings-heavy-precip-northeast)         |
| 筋状の雪雲・日本海     | `japansea-20141202`  | 2014-12-02 09:54              | `GPMCOR_DPR_1412020856_1028_004321_L2S_DD2_07A.h5` | [JAXA GPM 資料ページ](https://www.eorc.jaxa.jp/GPM/materials.html)                                                                         |

台風とハリケーンの中心は、表示用に独自に決めた位置です。公式の中心位置は、各気象機関の発表を参照してください。

## GSMaP：地表の全球降水分布

![2020年7月5日03時台UTCの、GSMaPの1時間降水強度を全球に表示した図。灰色は欠損で、高緯度に多い](docs/images/global-gsmap-20200705.png)

- 配布元：[JAXA G-Portal](https://gportal.jaxa.jp/)。GSMaP → 全球降水マップ（時間単位 HDF）、標準版05A
- 製品概要：[JAXA GSMaP](https://earth.jaxa.jp/ja/data/products/precipitation/index.html)
- 使用変数：`Grid/hourlyPrecipRate`。雨量計で補正する前の1時間平均降水強度で、単位はmm/h
- 変換処理：[gsmap_to_tiles.py](python/scripts/gsmap_to_tiles.py)。最近傍法でメルカトル図法に再投影し、0.01 mm/h単位で保存します。概観のタイルは有効な画素を平均して作ります
- 配信先：`app/public/data/{事例}/gsmap/`
- 出典表記：GSMaP / JAXA

DPRが通過した時刻を含む1時間分を表示します。元の全球格子には欠損が含まれます。

| 事例                   | 表示する1時間           | 元ファイル                               |
| ---------------------- | ----------------------- | ---------------------------------------- |
| 梅雨前線・静岡         | 2023-06-02 04:00〜04:59 | `GPMMRG_MAP_2306020400_H_L3S_MCH_05A.h5` |
| 台風11号・先島諸島     | 2022-09-03 22:00〜22:59 | `GPMMRG_MAP_2209032200_H_L3S_MCH_05A.h5` |
| ハリケーン・ルイジアナ | 2021-08-29 15:00〜15:59 | `GPMMRG_MAP_2108291500_H_L3S_MCH_05A.h5` |
| 7月豪雨・九州          | 2020-07-05 03:00〜03:59 | `GPMMRG_MAP_2007050300_H_L3S_MCH_05A.h5` |
| 雷雨・アメリカ中南部   | 2018-02-24 16:00〜16:59 | `GPMMRG_MAP_1802241600_H_L3S_MCH_05A.h5` |
| 冬の嵐・アメリカ北東部 | 2016-01-23 12:00〜12:59 | `GPMMRG_MAP_1601231200_H_L3S_MCH_05A.h5` |
| 筋状の雪雲・日本海     | 2014-12-02 09:00〜09:59 | `GPMMRG_MAP_1412020900_H_L3S_MCH_05A.h5` |

## GPM_MERGIR：赤外雲画像

![2020年7月5日03:30 UTCの、MERGIRの赤外輝度温度を全球に表示した図。観測範囲は南緯60度から北緯60度まで](docs/images/global-mergir-20200705.png)

- データ作成元：NOAA / NCEP / CPC
- 配布元：NASA GES DISC
- 製品名：NCEP/CPC L3 Half Hourly 4km Global (60S–60N) Merged IR V1。検索名は `GPM_MERGIR`
- 製品案内：[NASA GPMの製品ページ](https://gpm.nasa.gov/data/directory/ncepcpc-level-3-merged-infrared-brightness-temperatures-0)
- DOI：[10.5067/P4HZB9N27EKU](https://doi.org/10.5067/P4HZB9N27EKU)
- 使用変数：`Tb`（赤外輝度温度、K）。約4 km格子、南緯60度〜北緯60度、30分間隔
- 配信先：`app/public/data/{事例}/mergir/`
- 出典表記：NOAA/NCEP/CPC · NASA GES DISC

DPRが通過した時刻にもっとも近い1時刻分を表示します。1ファイルには2時刻分が入っています。

| 事例                   | 表示する時刻     | 元ファイル                      |
| ---------------------- | ---------------- | ------------------------------- |
| 梅雨前線・静岡         | 2023-06-02 04:30 | `merg_2023060204_4km-pixel.nc4` |
| 台風11号・先島諸島     | 2022-09-03 22:30 | `merg_2022090322_4km-pixel.nc4` |
| ハリケーン・ルイジアナ | 2021-08-29 15:00 | `merg_2021082915_4km-pixel.nc4` |
| 7月豪雨・九州          | 2020-07-05 03:30 | `merg_2020070503_4km-pixel.nc4` |
| 雷雨・アメリカ中南部   | 2018-02-24 16:00 | `merg_2018022416_4km-pixel.nc4` |
| 冬の嵐・アメリカ北東部 | 2016-01-23 12:30 | `merg_2016012312_4km-pixel.nc4` |
| 筋状の雪雲・日本海     | 2014-12-02 09:30 | `merg_2014120209_4km-pixel.nc4` |

### 赤外雲画像の表示用の加工

輝度温度の低いところほど白く見せる、表示用の配色です。変換処理は [merg_to_tiles.py](python/scripts/merg_to_tiles.py) にあります。

- 元格子の9画素以下の閉じた欠損だけを、周囲8 km以内の観測値から補間します。大きな欠損と画像端はそのまま残します
- 双線形補間でメルカトル図法に再投影し、輝度温度を白の不透明度に変換します。230 K以下は不透明、290 K以上と欠損は透明です
- 観測範囲の端をなじませるため、緯度50度から60度にかけて徐々に透明にします

### 雲の立体表示

赤外輝度温度から雲頂の高さを見積もり、全球の雲を立体で描画します。変換処理は [merg_to_cloud_relief.py](python/scripts/merg_to_cloud_relief.py) にあります。配信先は `app/public/data/{事例}/cloud-relief.zarr/` です。

- 雲頂の高さは、地表の温度と輝度温度の差を、標準大気の気温減率 6.5 K/km で割って求めます
- 地表の温度は緯度だけで決まる目安の値で、赤道で300 K、南北60度で約280 Kです。地表の温度より15 K以上冷たい画素を雲とみなします
- 季節や海陸によらず同じ値を使うため、寒い季節の事例では雲頂が高めに出ます

### JAXA 3D RAINFALL WATCHとの関係

[3DRAINユーザーガイドの「雲画像」](https://www.eorc.jaxa.jp/GPM/3DRAIN/userguide_j.html)と[NASAのGPM_MERGIR製品説明](https://data.nasa.gov/dataset/ncep-cpc-l3-half-hourly-4km-global-60s-60n-merged-ir-v1-gpm-mergir-at-ges-disc-586ed)を見比べると、どちらも元の観測データはNOAA/CPCの同じ全球合成赤外データ系列だと判断できます。配布経路とファイル形式は異なります。
このアプリでは、GES DISCのデータから白さ・透明度・再投影を独自に処理しています。

## ERA5：上空の風

上空約1.5 kmの風を、流れる線で重ねます。

- 作成元：Copernicus Climate Change Service（C3S）、[ERA5 気圧面データ](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-pressure-levels)
- 取得先：Google Cloudの公開データ [ARCO-ERA5](https://github.com/google-research/arco-era5)。`ar/full_37-1h-0p25deg-chunk-1.zarr-v3` から必要な時刻だけを読みます
- 使用変数：850 hPaの `u_component_of_wind` と `v_component_of_wind`。上空約1.5 kmの風にあたります
- 時刻：DPRが表示の中心を通過した時刻に一番近い正時
- 範囲：表示の中心の周り、東西60度・南北50度。格子の間隔は0.25度です
- 変換処理：[era5_wind_to_grid.py](python/scripts/era5_wind_to_grid.py)
- 配信先：`app/public/data/{事例}/wind/`

| `scene`              | 時刻             | 西   | 南  | 東  | 北  |
| -------------------- | ---------------- | ---- | --- | --- | --- |
| `fuji-20230602`      | 2023-06-02 04:00 | 111  | 11  | 171 | 61  |
| `hinnamnor-20220903` | 2022-09-03 23:00 | 95   | 0   | 155 | 50  |
| `ida-20210829`       | 2021-08-29 15:00 | -120 | 4   | -60 | 54  |
| `kyushu-20200705`    | 2020-07-05 04:00 | 99   | 6   | 159 | 56  |
| `arkansas-20180224`  | 2018-02-24 16:00 | -125 | 9   | -65 | 59  |
| `blizzard-20160123`  | 2016-01-23 13:00 | -102 | 14  | -42 | 64  |
| `japansea-20141202`  | 2014-12-02 10:00 | 105  | 12  | 165 | 62  |

ERA5は観測と数値モデルを組み合わせた再解析値で、実測そのものではありません。流れる線は、風がこの時刻のまま変わらないとみなして描いています。

ロッキー山脈のように標高が約1.5 kmを超える場所では、850 hPaの面が地面の下になります。そこの風は計算で補われた値で、実際には吹いていません。

## 背景地図・地名・海岸線

位置を確かめるための背景で、どの事例でも共通のデータを使います。

| 用途         | 参照元                       | 接続先                                                                                            |
| ------------ | ---------------------------- | ------------------------------------------------------------------------------------------------- |
| 背景画像     | USGS ImageryOnly             | `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}` |
| 地名・行政界 | OpenStreetMap / OpenMapTiles | `https://tile.openstreetmap.jp/static/planet.pmtiles`                                             |
| 海岸線       | Natural Earth                | `app/public/data/coastline/`。配信データに同梱                                                    |

出典表記は `USGS`、`© OpenStreetMap contributors · OpenMapTiles`、`Natural Earth` です。接続設定は [main.ts](app/src/main.ts) と [place-labels.json](app/src/map-styles/place-labels.json) にあります。

海岸線はNatural Earthの `ne_10m_coastline`・`ne_50m_coastline`・`ne_110m_coastline` を変換したものです。Natural Earthはパブリックドメインです。変換処理は [natural_earth_coastline.py](python/scripts/natural_earth_coastline.py) にあります。
