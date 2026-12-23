"""GPM_MERGIRの赤外輝度温度を、30分ごとの白い半透明のPMTilesに変換する。"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path

import h5py
import numpy as np
from PIL import Image
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from cloud_gap_interpolation import fill_small_cloud_gaps, INTERPOLATION

# リポジトリ直下。どこから実行しても既定のパスがずれないようにする
REPO_ROOT = Path(__file__).resolve().parents[2]

TILE_SIZE = 256
MAX_ZOOM = 5
MERCATOR_LIMIT = 20037508.342789244


# 輝度温度[K]と不透明度の対応。低温ほど白く濃くし、290 K以上は透明にする。
# 雲マスクや雲量の推定値ではなく、表示用の配色。
ALPHA_STOPS = [(230.0, 1.0), (260.0, 0.55), (280.0, 0.18), (290.0, 0.0)]
# 不透明度の段階数。0.6倍で重ねるので64段階でも段差は見分けられず、WebPのロスレス圧縮がよく効く
ALPHA_LEVELS = 64
# WebPの圧縮の強さ。6は4よりファイルが約15%小さくなるが、約60倍遅い
WEBP_METHOD = 4
REVISION = "white-alpha-webp-v1"
# MERGIRの観測範囲。これより高緯度にはデータがない
DATA_LATITUDE = 60.0


def edge_fade(size: int, degrees: float) -> np.ndarray:
    """メルカトルの各行について、データ範囲の端である南北60度に向けて0へ下がる係数を返す。"""
    rows = (np.arange(size) + 0.5) / size
    latitude = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * rows))))
    t = np.clip((DATA_LATITUDE - np.abs(latitude)) / degrees, 0.0, 1.0)
    # 端で急に止まって見えないよう、smoothstepで両端をなだらかにする
    return (t * t * (3 - 2 * t))[:, None]


def encode_tiles(values: np.ndarray, zoom: int, fade_degrees: float = 0.0) -> list[tuple[int, bytes]]:
    # 輝度温度を不透明度に焼き込み、白一色のロスレスWebPにする。
    # 透明な画素も色は白にしておき、表示側で線形補間しても縁が灰色ににじまないようにする。
    # 0以下の欠損は透明にする。
    kelvin, opacity = zip(*ALPHA_STOPS)
    alpha = np.where(values > 0, np.interp(values, kelvin, opacity, left=1.0, right=0.0), 0.0)
    # 指定があれば、南北60度で雲がぱっきり切れて見えないよう、端の手前から徐々に透明にする
    if fade_degrees > 0:
        alpha *= edge_fade(values.shape[0], fade_degrees)
    alpha = np.rint(np.rint(alpha * (ALPHA_LEVELS - 1)) * 255 / (ALPHA_LEVELS - 1)).astype(np.uint8)
    white = np.full_like(alpha, 255)
    tiles = []
    for y in range(2**zoom):
        for x in range(2**zoom):
            rows = slice(y * TILE_SIZE, (y + 1) * TILE_SIZE)
            columns = slice(x * TILE_SIZE, (x + 1) * TILE_SIZE)
            pixels = np.stack([white[rows, columns]] * 3 + [alpha[rows, columns]], axis=-1)
            buffer = BytesIO()
            # exactを付けないと、透明な画素の色が圧縮のために書き換わり、縁がにじむ
            Image.fromarray(pixels).save(buffer, format="WEBP", lossless=True, quality=100, method=WEBP_METHOD, exact=True)
            tiles.append((zxy_to_tileid(zoom, x, y), buffer.getvalue()))
    return tiles


def convert(path: Path, output: Path, fade_degrees: float = 0.0) -> list[dict]:
    revision = f"{REVISION}-fade{fade_degrees:g}" if fade_degrees > 0 else REVISION
    frames = []
    with h5py.File(path) as source:
        lon, lat = source["lon"][...], source["lat"][...]
        times = source["time"][...]
        units = np.asarray(source["time"].attrs["units"]).reshape(-1)[0]
        units = units.decode("utf-8") if isinstance(units, bytes) else str(units)
        if units != "days since 1970-01-01 00:00:00":
            raise ValueError(f"対応していない時刻の単位です: {units}")
        if source["Tb"].shape != (len(times), len(lat), len(lon)) or not (
            np.allclose(lon, np.linspace(-180 + 180 / len(lon), 180 - 180 / len(lon), len(lon)), atol=1e-4)
            and np.allclose(lat, np.linspace(-60 + 60 / len(lat), 60 - 60 / len(lat), len(lat)), atol=1e-4)
        ):
            raise ValueError(f"対応していない格子の並びです: {path}")
        for i, days in enumerate(times):
            instant = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=round(float(days) * 86400))
            frame_id = instant.strftime("%Y%m%d%H%M")
            values = source["Tb"][i].astype(np.float32)
            valid = np.isfinite(values) & (values > 0)
            minimum, maximum = float(values[valid].min()), float(values[valid].max())
            missing_count = int((~valid).sum())
            values, filled = fill_small_cloud_gaps(values, lon, lat)
            filled_count = int(filled.sum())
            valid |= filled
            del filled
            raster = np.where(valid, values, -1)[::-1].copy()
            size = TILE_SIZE * 2**MAX_ZOOM
            projected = np.full((size, size), -1, dtype=np.float32)
            reproject(
                source=raster,
                destination=projected,
                src_transform=from_bounds(-180, -60, 180, 60, len(lon), len(lat)),
                src_crs="EPSG:4326",
                src_nodata=-1,
                dst_transform=from_bounds(-MERCATOR_LIMIT, -MERCATOR_LIMIT, MERCATOR_LIMIT, MERCATOR_LIMIT, size, size),
                dst_crs="EPSG:3857",
                dst_nodata=-1,
                resampling=Resampling.bilinear,
            )
            del raster, values, valid
            tiles = []
            for zoom in range(MAX_ZOOM, -1, -1):
                tiles.extend(encode_tiles(projected, zoom, fade_degrees))
                if zoom:
                    n = projected.shape[0] // 2
                    cells = projected.reshape(n, 2, n, 2)
                    count = (cells > 0).sum(axis=(1, 3))
                    summed = np.where(cells > 0, cells, 0).sum(axis=(1, 3))
                    projected = np.divide(summed, count, out=np.full((n, n), -1, dtype=np.float32), where=count > 0)
            archive = output / f"{frame_id}.pmtiles"
            temporary = archive.with_suffix(".pmtiles.tmp")
            time = instant.isoformat().replace("+00:00", "Z")
            with write(temporary) as writer:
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
                        "min_lat_e7": -600000000,
                        "max_lat_e7": 600000000,
                        "center_zoom": 1,
                        "center_lon_e7": 0,
                        "center_lat_e7": 0,
                    },
                    {
                        "name": f"GPM_MERGIR {time}",
                        "attribution": "NOAA/NCEP/CPC · NASA GES DISC",
                        "source": path.name,
                        "variable": "Tb",
                        "encoding": "white-alpha",
                        "alphaStops": ALPHA_STOPS,
                        "alphaLevels": ALPHA_LEVELS,
                        "edgeFadeDegrees": fade_degrees,
                        "tileSize": TILE_SIZE,
                        "time": time,
                        "interpolation": {**INTERPOLATION, "filledPixels": filled_count, "missingPixelsBefore": missing_count},
                    },
                )
            temporary.replace(archive)
            print(f"{archive.name}: {archive.stat().st_size / 1024**2:.2f} MiB, {minimum:.0f}–{maximum:.0f} K, filled {filled_count:,}/{missing_count:,} missing pixels", flush=True)
            frames.append({"id": frame_id, "time": time, "source": path.name, "archive": archive.name, "min": minimum, "max": maximum,
                           "revision": revision, "filledPixels": filled_count, "missingPixelsBefore": missing_count})
    return frames


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=REPO_ROOT / "data/raw/mergir/20200705")
    parser.add_argument("--output", type=Path, default=REPO_ROOT / "app/public/data/kyushu-20200705/mergir")
    parser.add_argument(
        "--edge-fade",
        type=float,
        default=10.0,
        metavar="DEGREES",
        help="南北60度の端から内側へ、この緯度幅をかけて徐々に透明にする。既定は10度。0なら端で切れたまま",
    )
    args = parser.parse_args()
    paths = sorted(args.input.glob("merg_*_4km-pixel.nc4"))
    if not paths:
        parser.error("GPM_MERGIRのNetCDFファイルが見つかりません")
    args.output.mkdir(parents=True, exist_ok=True)
    frames = [frame for path in paths for frame in convert(path, args.output, args.edge_fade)]
    manifest = {"version": 2, "variable": "Tb", "encoding": "white-alpha", "alphaStops": ALPHA_STOPS, "alphaLevels": ALPHA_LEVELS, "edgeFadeDegrees": args.edge_fade, "tileSize": TILE_SIZE, "maxzoom": MAX_ZOOM, "bounds": [-180, -60, 180, 60], "frames": frames, "interpolation": INTERPOLATION}
    index = args.output / "manifest.json.tmp"
    index.write_text(json.dumps(manifest, ensure_ascii=False, indent=4) + "\n")
    index.replace(args.output / "manifest.json")


if __name__ == "__main__":
    main()
