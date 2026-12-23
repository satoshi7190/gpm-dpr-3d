"""MERGIRの赤外輝度温度から全球の雲頂の高さを見積もり、雲の立体表示に使うZarrを書き出す。

雲頂の高さは、地表の温度と輝度温度の差を、標準大気の気温減率 6.5 K/km で割って求める。
地表の温度は、緯度だけで決まる目安の値とする。赤道で300 K、南北60度で約280 K。
季節や海陸の違いは見ないので、高さは目安として扱う。

出力は Zarr v3 のグループで、粗い順に3段階の配列を持つ。
- 32km・16km・8km：元の4 km格子を、8・4・2格子ずつ平均したもの
- 各配列の形は（タイルの行, タイルの列, 257, 257）で、1タイルが1チャンク
- タイルは256格子ぶんに、東隣と北隣のタイルの最初の1列・1行を足して持つ。描画したときに、つなぎ目に隙間ができないようにするため
- 値は1バイトで、値×heightStep が高さのメートル数になる。0は雲なし。タイルの中は西から東へ先に並べ、行は南から北の順
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

import h5py
import numpy as np
import zarr
from zarr.codecs import BloscCodec

from cloud_gap_interpolation import fill_small_cloud_gaps

LAPSE_RATE = 6.5  # K/km。標準大気の気温減率
HEIGHT_STEP = 64  # m。1バイトで約16 kmまで表す
CLEAR_MARGIN = 15.0  # K。地表の温度よりこれ以上冷たい画素だけを雲とする
EQUATOR_TEMPERATURE = 300.0  # K
POLAR_TEMPERATURE = 273.0  # K。cos²(緯度)で赤道の値とつなぐ。南北60度では約280 K
TILE = 256
# 段階の名前と、元の格子を何個ずつ平均するか。粗い順に並べる
LEVELS = [("32km", 8), ("16km", 4), ("8km", 2)]


def surface_temperature(latitude: np.ndarray) -> np.ndarray:
    """緯度（度）から、地表の温度の目安（K）を返す。"""
    return POLAR_TEMPERATURE + (EQUATOR_TEMPERATURE - POLAR_TEMPERATURE) * np.cos(np.radians(latitude)) ** 2


def cloud_top_height(tb: np.ndarray, surface: np.ndarray | float) -> np.ndarray:
    """輝度温度（K）から雲頂の高さ（m）を返す。雲なしや欠損は0。"""
    height = (surface - tb) / LAPSE_RATE * 1000
    height = np.clip(height, 0, 255 * HEIGHT_STEP)
    cloudy = np.isfinite(tb) & (tb > 0) & (tb < surface - CLEAR_MARGIN)
    return np.where(cloudy, height, 0).astype(np.float32)


def block_mean(values: np.ndarray, factor: int) -> np.ndarray:
    """factor×factor の格子ごとに平均して間引く。端の余りは捨てる。"""
    if factor == 1:
        return values
    ny, nx = (values.shape[0] // factor) * factor, (values.shape[1] // factor) * factor
    return values[:ny, :nx].reshape(ny // factor, factor, nx // factor, factor).mean(axis=(1, 3))


def smooth(values: np.ndarray) -> np.ndarray:
    """3×3の平均で、画素ごとのざらつきをならす。東西は日付変更線をまたいでつなぎ、南北の端は同じ値で延ばす。"""
    padded = np.pad(np.pad(values, ((0, 0), (1, 1)), mode="wrap"), ((1, 1), (0, 0)), mode="edge")
    ny, nx = values.shape
    return sum(padded[y : y + ny, x : x + nx] for y in range(3) for x in range(3)) / 9


def tile_level(heights: np.ndarray) -> tuple[np.ndarray, list[int]]:
    """格子をタイルに分け、（行, 列, 257, 257）の配列と、雲のあるタイルの番号を返す。"""
    ny, nx = heights.shape
    rows, columns = -(-ny // TILE), -(-nx // TILE)
    padded = np.zeros((rows * TILE + 1, columns * TILE + 1), np.uint8)
    padded[:ny, :nx] = heights
    # 東端のタイルは、日付変更線の向こうの最初の列とつなぐ
    padded[:ny, nx] = heights[:, 0]
    tiles = np.zeros((rows, columns, TILE + 1, TILE + 1), np.uint8)
    occupied = []
    for row in range(rows):
        for column in range(columns):
            tile = padded[row * TILE : row * TILE + TILE + 1, column * TILE : column * TILE + TILE + 1]
            tiles[row, column] = tile
            if tile.any():
                occupied.append(row * columns + column)
    return tiles, occupied


def convert(path: Path, index: int, output: Path) -> dict:
    with h5py.File(path) as source:
        lon, lat = source["lon"][...], source["lat"][...]
        days = float(source["time"][index])
        tb = source["Tb"][index].astype(np.float32)
    lon_step = 360 / len(lon)
    lat_step = 120 / len(lat)
    if not (
        np.allclose(lon, -180 + lon_step * (np.arange(len(lon)) + 0.5), atol=1e-4)
        and np.allclose(lat, -60 + lat_step * (np.arange(len(lat)) + 0.5), atol=1e-4)
    ):
        raise ValueError(f"対応していない格子の並びです: {path}")
    tb, _ = fill_small_cloud_gaps(tb, lon, lat)
    heights = cloud_top_height(tb, surface_temperature(lat)[:, None])
    del tb
    instant = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=round(days * 86400))
    group = zarr.open_group(output, mode="w", zarr_format=3)
    levels = []
    for name, factor in LEVELS:
        encoded = np.round(smooth(block_mean(heights, factor)) / HEIGHT_STEP).astype(np.uint8)
        tiles, occupied = tile_level(encoded)
        array = group.create_array(
            name,
            shape=tiles.shape,
            chunks=(1, 1, TILE + 1, TILE + 1),
            dtype="uint8",
            fill_value=0,
            compressors=[BloscCodec(cname="zstd", clevel=5, shuffle="noshuffle")],
        )
        array[...] = tiles
        levels.append(
            {
                "name": name,
                "width": int(encoded.shape[1]),
                "height": int(encoded.shape[0]),
                "rows": int(tiles.shape[0]),
                "columns": int(tiles.shape[1]),
                # 最初の格子の中心の経度・緯度と、格子の間隔（度）
                "origin": [-180 + lon_step * factor / 2, -60 + lat_step * factor / 2],
                "step": [lon_step * factor, lat_step * factor],
                "occupied": occupied,
            }
        )
        print(f"{name}: {encoded.shape[1]}×{encoded.shape[0]}、タイル {len(occupied)}/{tiles.shape[0] * tiles.shape[1]}")
    manifest = {
        "version": 2,
        "encoding": "uint8-height",
        "heightStep": HEIGHT_STEP,
        "tileSize": TILE,
        "levels": levels,
        "time": instant.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lapseRate": LAPSE_RATE,
        "clearMargin": CLEAR_MARGIN,
        "surfaceTemperature": {"equator": EQUATOR_TEMPERATURE, "pole": POLAR_TEMPERATURE, "shape": "cos2-latitude"},
        "source": path.name,
    }
    group.attrs["cloudRelief"] = manifest
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("input", type=Path, help="MERGIRのnc4ファイル")
    parser.add_argument("--index", type=int, default=0, help="ファイルの中の時刻の番号。0が正時、1が30分")
    parser.add_argument("--output", type=Path, required=True, help="書き出すZarrのディレクトリ")
    args = parser.parse_args()
    manifest = convert(args.input, args.index, args.output)
    print(f"{manifest['time']}: {args.output}")


if __name__ == "__main__":
    main()
