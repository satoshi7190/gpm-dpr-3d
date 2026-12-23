# GPM DPR 3D

GPM DPRが観測した降水の立体構造を、3Dの地図上に表示するWebアプリです。
Vite・TypeScript・MapLibre GL JS・Three.js・Tailwind CSSで作っています。

収録している観測事例は次の7つです。URLの `?scene=` で指定でき、指定しないときは台風11号を表示します。

| 事例                   | `scene`              |
| ---------------------- | -------------------- |
| 梅雨前線・静岡         | `fuji-20230602`      |
| 台風11号・先島諸島     | `hinnamnor-20220903` |
| ハリケーン・ルイジアナ | `ida-20210829`       |
| 7月豪雨・九州          | `kyushu-20200705`    |
| 雷雨・アメリカ中南部   | `arkansas-20180224`  |
| 冬の嵐・アメリカ北東部 | `blizzard-20160123`  |
| 筋状の雪雲・日本海     | `japansea-20141202`  |

表示の種類は `?variable=` で指定できます。`precipRate` が降水強度、`precipType` が降水タイプ、`phase` が雨と雪です。画面のタブにはありませんが、`zFactorFinal` を指定するとレーダ反射強度を表示します。

## 開発

```sh
pnpm install
pnpm dev
```

スマホの実機で確認するときは、次のコマンドで起動し、端末に出るQRコードを読み取ります。パソコンとスマホは同じWi-Fiにつなぎます。

```sh
pnpm mobile
```

## ビルドと公開

```sh
pnpm build
pnpm preview
```

`dist/` を静的ホスティングに置けば動きます。GitHub Pagesへは次のコマンドで公開します。

```sh
pnpm deploy:pages
```

公開先のURLは、`package.json` の `deploy:pages` に `SITE_URL` として書いてあります。OGP画像のURLとcanonical URLに使うので、公開先を変えるときはここを直します。

## 確認と整形

```sh
pnpm check:lod
pnpm check:height-intro
pnpm check:orbit-replacement
pnpm check:observation-scenes
pnpm format:check
```

## 観測事例の追加

1. `python/scripts/gpm_orbit_to_voxels.py` を実行し、`public/data/{事例ID}/` にZarrを作ります。手順はルートの[README](../README.md#データの変換)にあります。
2. `src/config/observation-scenes.ts` に事例のID、視点、全球降水と雲画像の配信先を登録します。
