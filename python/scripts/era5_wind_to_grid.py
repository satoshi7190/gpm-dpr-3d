"""ERA5の指定した気圧面の風を切り出し、Webで流れる線として描くための格子に書き出す。

データは、Google Cloudで公開されている ARCO ERA5 のZarrから、必要な時刻のチャンクだけを直接読む。
1つの時刻のチャンクに全球・全気圧面が入っているので、東西風と南北風で合わせて約240 MBを通信する。

出力は次の2ファイル。
- wind.json：範囲・格子の間隔・時刻・気圧面などの情報
- wind.bin：東西風と南北風を交互に並べた、リトルエンディアンの16ビット整数。
  値×scale が m/s になる。西から東へ先に並べ、行は南から北の順
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from numcodecs import Blosc

STORE = "https://storage.googleapis.com/gcp-public-data-arco-era5/ar/full_37-1h-0p25deg-chunk-1.zarr-v3"
EPOCH = datetime(1900, 1, 1, tzinfo=timezone.utc)
SHAPE = (37, 721, 1440)
STEP = 0.25  # 度
SCALE = 0.01  # m/s。整数1あたりの風速


def read_chunk(name: str, key: str, dtype: str, cache: Path | None) -> np.ndarray:
    """Zarrの1チャンクを読む。cache を指定すると、2回目からは保存したファイルを使う。"""
    saved = cache / f"{name}-{key}" if cache else None
    if saved and saved.exists():
        data = saved.read_bytes()
    else:
        with urlopen(f"{STORE}/{name}/{key}", timeout=600) as response:
            data = response.read()
        if saved:
            saved.parent.mkdir(parents=True, exist_ok=True)
            saved.write_bytes(data)
    return np.frombuffer(Blosc().decode(data), dtype=dtype)


def crop(field: np.ndarray, west: float, south: float, east: float, north: float) -> np.ndarray:
    """北から南・経度0から並ぶ全球の格子を切り出し、南から北の順にして返す。"""
    rows = np.arange(round((south + 90) / STEP), round((north + 90) / STEP) + 1)
    columns = np.arange(round(west / STEP), round(east / STEP) + 1) % field.shape[1]
    return field[::-1][np.ix_(rows, columns)]


def convert(instant: datetime, level: int, bounds: list[float], output: Path, cache: Path | None) -> dict:
    west, south, east, north = bounds
    hours = (instant - EPOCH).total_seconds() / 3600
    if hours != int(hours):
        raise ValueError("ERA5は1時間ごとなので、時刻は正時で指定してください")
    levels = read_chunk("level", "0", "<i8", cache)
    index = int(np.flatnonzero(levels == level)[0])
    winds = []
    for name in ("u_component_of_wind", "v_component_of_wind"):
        field = read_chunk(name, f"{int(hours)}.0.0.0", "<f4", cache).reshape(SHAPE)[index]
        winds.append(crop(field, west, south, east, north))
    values = np.stack(winds, axis=-1)
    if not np.isfinite(values).all():
        raise ValueError("風のデータに欠損があります")
    speed = np.hypot(values[..., 0], values[..., 1])
    manifest = {
        "version": 1,
        "encoding": "int16-uv",
        "scale": SCALE,
        "origin": [west, south],
        "step": STEP,
        "width": values.shape[1],
        "height": values.shape[0],
        "time": instant.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "level": level,
        "maxSpeed": round(float(speed.max()), 2),
        "source": "ERA5 (ARCO-ERA5)",
    }
    output.mkdir(parents=True, exist_ok=True)
    (output / "wind.bin").write_bytes(np.round(values / SCALE).astype("<i2").tobytes())
    (output / "wind.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=4) + "\n")
    row, column = np.unravel_index(speed.argmax(), speed.shape)
    print(f"最大風速 {speed.max():.1f} m/s（経度{west + column * STEP:.2f}・緯度{south + row * STEP:.2f}）")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--time", required=True, help="UTCの正時。例：2022-09-03T23:00")
    parser.add_argument("--level", type=int, default=850, help="気圧面（hPa）。850で上空約1.5 km")
    parser.add_argument("--bounds", type=float, nargs=4, required=True, metavar=("西", "南", "東", "北"))
    parser.add_argument("--output", type=Path, required=True, help="書き出すディレクトリ")
    parser.add_argument("--cache", type=Path, help="読み込んだチャンクを残すディレクトリ")
    args = parser.parse_args()
    instant = datetime.fromisoformat(args.time).replace(tzinfo=timezone.utc)
    manifest = convert(instant, args.level, args.bounds, args.output, args.cache)
    print(f"{manifest['time']}: {manifest['width']}×{manifest['height']} → {args.output}")


if __name__ == "__main__":
    main()
