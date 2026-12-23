"""GPM DPRの降水プロファイルを、静的なボクセルデータに変換する。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import h5py
import numpy as np

# リポジトリ直下。どこから実行しても既定のパスがずれないようにする
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = str(REPO_ROOT / "data/raw/dpr/20260410/GPMCOR_KUR_2604100345_0518_068734_L2S_DU2_08A.nc")
DIMENSIONS = (64, 64, 32)  # longitude, latitude, height; longitude varies fastest


def read_values(dataset: h5py.Dataset, selection=Ellipsis) -> np.ndarray:
    values = dataset[selection].astype(np.float64)
    for key in ("_FillValue", "missing_value"):
        if key in dataset.attrs:
            for missing in np.asarray(dataset.attrs[key]).flat:
                values[values == missing] = np.nan
    return values


def accumulate_voxels(longitude, latitude, height, rain, *, west, south,
                      resolution, height_step, dimensions=DIMENSIONS):
    """半開区間のセルへ集約する。欠損は除き、観測された0 mm/hは平均に含める。"""
    nx, ny, nz = dimensions
    horizontal_valid = (
        np.isfinite(longitude) & np.isfinite(latitude)
        & (longitude >= west) & (longitude < west + nx * resolution)
        & (latitude >= south) & (latitude < south + ny * resolution)
    )
    valid = (
        horizontal_valid[..., None] & np.isfinite(height) & np.isfinite(rain)
        & (height >= 0) & (height < nz * height_step) & (rain >= 0)
    )
    scan, ray, level = np.nonzero(valid)
    x = np.floor((longitude[scan, ray] - west) / resolution).astype(int)
    y = np.floor((latitude[scan, ray] - south) / resolution).astype(int)
    z = np.floor(height[scan, ray, level] / height_step).astype(int)
    indices = x + nx * (y + ny * z)
    size = nx * ny * nz
    return (
        np.bincount(indices, weights=rain[valid], minlength=size),
        np.bincount(indices, minlength=size),
    )


def observation_time(source: h5py.File, scan: int) -> str:
    fields = [int(source[f"FS/ScanTime/{key}"][scan]) for key in
              ("Year", "Month", "DayOfMonth", "Hour", "Minute", "Second")]
    year, month, day, hour, minute, second = fields
    return f"{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z"


def convert(input_path: Path, output_dir: Path, center=None,
            resolution=0.05, height_step=500.0) -> dict:
    if not np.isfinite(resolution) or not 0 < resolution <= 1:
        raise ValueError("resolutionは0より大きく1以下にしてください")
    if not np.isfinite(height_step) or height_step <= 0:
        raise ValueError("height-stepは正の有限値にしてください")
    nx, ny, nz = DIMENSIONS
    with h5py.File(input_path, "r") as source:
        longitude = read_values(source["FS/Longitude"])
        latitude = read_values(source["FS/Latitude"])
        if center is None:
            surface = read_values(source["FS/SLV/precipRateNearSurface"])
            surface[~np.isfinite(longitude) | ~np.isfinite(latitude) | (surface < 0)] = np.nan
            peak = np.unravel_index(np.nanargmax(surface), surface.shape)
            center = (float(longitude[peak]), float(latitude[peak]))
        center_lon, center_lat = center
        if not np.all(np.isfinite(center)):
            raise ValueError("centerは有限の緯度経度で指定してください")
        west = np.floor(center_lon / resolution) * resolution - nx / 2 * resolution
        south = np.floor(center_lat / resolution) * resolution - ny / 2 * resolution
        east, north = west + nx * resolution, south + ny * resolution
        if west < -180 or east > 180 or south < -90 or north > 90:
            raise ValueError("この変換は日付変更線や極をまたぐ領域には対応していません")
        inside = ((longitude >= west) & (longitude < east)
                  & (latitude >= south) & (latitude < north))
        scans = np.flatnonzero(inside.any(axis=1))
        if not scans.size:
            raise ValueError("指定範囲に観測データがありません")
        rain_dataset = source["FS/SLV/precipRate"]
        height_dataset = source["FS/PRE/height"]
        if rain_dataset.shape != height_dataset.shape or rain_dataset.shape[:2] != longitude.shape:
            raise ValueError("降水強度・高さ・緯度経度の配列の形が一致しません")
        totals = np.zeros(nx * ny * nz, dtype=np.float64)
        counts = np.zeros(nx * ny * nz, dtype=np.int64)
        for start in range(int(scans[0]), int(scans[-1]) + 1, 128):
            selection = slice(start, min(start + 128, int(scans[-1]) + 1))
            sums, samples = accumulate_voxels(
                longitude[selection], latitude[selection],
                read_values(height_dataset, selection), read_values(rain_dataset, selection),
                west=west, south=south, resolution=resolution, height_step=height_step,
            )
            totals += sums
            counts += samples
        observed = counts > 0
        if not observed.any():
            raise ValueError("指定範囲に有効な降水プロファイルがありません")
        values = np.full(totals.shape, -1, dtype="<f4")
        values[observed] = totals[observed] / counts[observed]
        manifest = {
            "version": 1,
            "source": input_path.name,
            "variable": "FS/SLV/precipRate",
            "units": "mm/h",
            "data": "precipitation.f32",
            "dtype": "float32-le",
            "order": "x-fastest",
            "noData": -1,
            "dimensions": list(DIMENSIONS),
            "bounds": {"west": float(west), "south": float(south),
                       "east": float(east), "north": float(north),
                       "minHeight": 0, "maxHeight": nz * height_step},
            "resolution": {"longitude": resolution, "latitude": resolution, "height": height_step},
            "center": [center_lon, center_lat],
            "time": {"start": observation_time(source, int(scans[0])),
                     "end": observation_time(source, int(scans[-1]))},
            "aggregation": "mean of valid samples within each cell; no interpolation",
            "positioning": "FS/Longitude and FS/Latitude shared by all height bins of each ray",
            "observedCells": int(observed.sum()),
            "rainCells": int((values > 0).sum()),
            "min": float(values[observed].min()),
            "max": float(values[observed].max()),
        }
    output_dir.mkdir(parents=True, exist_ok=True)
    values.tofile(output_dir / manifest["data"])
    (output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, allow_nan=False) + "\n")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", default=DEFAULT_INPUT)
    parser.add_argument("--output", default=str(REPO_ROOT / "app/public/data/gpm"))
    parser.add_argument("--center", nargs=2, type=float, metavar=("LON", "LAT"))
    parser.add_argument("--resolution", type=float, default=0.05, help="水平セル幅（度）")
    parser.add_argument("--height-step", type=float, default=500, help="鉛直セル幅（m）")
    args = parser.parse_args()
    result = convert(Path(args.input), Path(args.output), args.center, args.resolution, args.height_step)
    print(f"saved: {args.output} ({result['observedCells']:,} observed cells, max {result['max']:.2f} mm/h)")
