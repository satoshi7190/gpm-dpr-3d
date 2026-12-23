"""GSMaPの1時間ごとの降水強度を、数値をロスレスWebPに収めたPMTilesへ変換する。"""

from __future__ import annotations

import argparse
import json
from io import BytesIO
from pathlib import Path

import h5py
import numpy as np
from PIL import Image
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

# リポジトリ直下。どこから実行しても既定のパスがずれないようにする
REPO_ROOT = Path(__file__).resolve().parents[2]

TILE_SIZE = 256
MAX_ZOOM = 4
MERCATOR_LIMIT = 20037508.342789244

# WebPの圧縮の強さ。6は4よりファイルが小さくなるが、大幅に遅い
WEBP_METHOD = 4
# 配信URLに付ける版。タイルの形式を変えたら上げ、古いタイルがキャッシュから使われないようにする
REVISION = "webp-v1"

def metadata(value: bytes) -> dict[str, str]:
    return dict(part.strip().split("=", 1) for part in value.decode().split(";") if "=" in part)


def encode_tiles(values: np.ndarray, zoom: int) -> list[tuple[int, bytes]]:
    # 0は欠損、1は降水量0。それ以外は0.01 mm/h単位の値+1。
    encoded = np.where(values >= 0, np.rint(np.maximum(values, 0) * 100) + 1, 0).astype(np.uint32)
    if encoded.max() > 0xFFFFFF:
        raise ValueError("降水強度が画像の符号化範囲を超えています")
    tiles = []
    for y in range(2**zoom):
        for x in range(2**zoom):
            tile = encoded[y * TILE_SIZE : (y + 1) * TILE_SIZE, x * TILE_SIZE : (x + 1) * TILE_SIZE]
            rgb = np.stack([(tile >> 16) & 255, (tile >> 8) & 255, tile & 255], axis=-1).astype(np.uint8)
            buffer = BytesIO()
            # 数値を色に入れているので、値が変わらないロスレスで保存する。PNGより約35%小さい
            Image.fromarray(rgb).save(buffer, format="WEBP", lossless=True, quality=100, method=WEBP_METHOD, exact=True)
            tiles.append((zxy_to_tileid(zoom, x, y), buffer.getvalue()))
    return tiles


def convert(path: Path, output: Path) -> dict:
    with h5py.File(path) as source:
        header = metadata(source.attrs["FileHeader"])
        grid = source["Grid"]
        longitude = grid["Longitude"][:, 0]
        latitude = grid["Latitude"][0, :]
        values = grid["hourlyPrecipRate"][...]
        if values.shape != (3600, 1800) or not (
            np.allclose(longitude, np.arange(3600) * 0.1 - 179.95, atol=2e-5)
            and np.allclose(latitude, np.arange(1800) * 0.1 - 89.95, atol=2e-5)
        ):
            raise ValueError(f"対応していない格子の並びです: {path}")
    valid = np.isfinite(values) & (values >= 0)
    maximum = float(values[valid].max())
    # HDFは[西→東, 南→北]。画像の[北→南, 西→東]に並べ直す。
    raster = np.where(valid, values, -1).T[::-1].copy()
    size = TILE_SIZE * 2**MAX_ZOOM
    projected = np.full((size, size), -1, dtype=np.float32)
    reproject(
        source=raster,
        destination=projected,
        src_transform=from_bounds(-180, -90, 180, 90, 3600, 1800),
        src_crs="EPSG:4326",
        src_nodata=-1,
        dst_transform=from_bounds(-MERCATOR_LIMIT, -MERCATOR_LIMIT, MERCATOR_LIMIT, MERCATOR_LIMIT, size, size),
        dst_crs="EPSG:3857",
        dst_nodata=-1,
        resampling=Resampling.nearest,
    )
    frame_id = header["StartGranuleDateTime"][:13].replace("-", "").replace("T", "")
    tiles = []
    for zoom in range(MAX_ZOOM, -1, -1):
        tiles.extend(encode_tiles(projected, zoom))
        if zoom:
            # 概観では2×2画素のうち有効な画素を平均する。欠損は平均に含めず、降水量0の画素は含める。
            n = projected.shape[0] // 2
            cells = projected.reshape(n, 2, n, 2)
            count = (cells >= 0).sum(axis=(1, 3))
            summed = np.where(cells >= 0, cells, 0).sum(axis=(1, 3))
            projected = np.divide(summed, count, out=np.full((n, n), -1, dtype=np.float32), where=count > 0)
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"{frame_id}.pmtiles"
    temporary = archive.with_suffix(".pmtiles.tmp")
    with write(temporary) as writer:
        # Hilbert順で書き込む。近いタイルがファイルの中でも近くに並び、同じ内容のタイルは重複を除ける。
        for tile_id, data in sorted(tiles):
            writer.write_tile(tile_id, data)
        writer.finalize(
            {
                "tile_type": TileType.WEBP,
                "tile_compression": Compression.NONE,
                "min_zoom": 0,
                "max_zoom": MAX_ZOOM,
                "min_lon_e7": -1800000000,
                "max_lon_e7": 1800000000,
                "min_lat_e7": -850511287,
                "max_lat_e7": 850511287,
                "center_zoom": 1,
                "center_lon_e7": 0,
                "center_lat_e7": 0,
            },
            {
                "name": f"GSMaP {header['StartGranuleDateTime']}",
                "attribution": "GSMaP / JAXA",
                "source": path.name,
                "variable": "Grid/hourlyPrecipRate",
                "units": "mm/h",
                "encoding": "centi-mm-plus-one",
                "tileSize": TILE_SIZE,
            },
        )
    temporary.replace(archive)
    print(f"{archive.name}: {archive.stat().st_size / 1024**2:.2f} MiB, {len(tiles)} tiles")
    return {
        "id": frame_id,
        "source": path.name,
        "start": header["StartGranuleDateTime"],
        "end": header["StopGranuleDateTime"],
        "max": maximum,
        "archive": archive.name,
        "revision": REVISION,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=REPO_ROOT / "data/raw/gsmap/20200705")
    parser.add_argument("--output", type=Path, default=REPO_ROOT / "app/public/data/kyushu-20200705/gsmap")
    args = parser.parse_args()
    paths = sorted(args.input.glob("GPMMRG_MAP_*_H_L3S_MCH_*.h5"))
    if not paths:
        parser.error("GSMaPの時間単位HDFファイルが見つかりません")
    frames = [convert(path, args.output) for path in paths]
    manifest = {
        "version": 2,
        "variable": "Grid/hourlyPrecipRate",
        "units": "mm/h",
        "tileSize": TILE_SIZE,
        "maxzoom": MAX_ZOOM,
        "encoding": "centi-mm-plus-one",
        "frames": frames,
    }
    index = args.output / "manifest.json.tmp"
    index.write_text(json.dumps(manifest, ensure_ascii=False, indent=4) + "\n")
    index.replace(args.output / "manifest.json")


if __name__ == "__main__":
    main()
