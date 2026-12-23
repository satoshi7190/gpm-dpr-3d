"""全スキャンを5度ごとのタイルに分け、概観用と詳細用のZarr v3を書き出す。"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path

import h5py
import numpy as np
import zarr
from zarr.codecs import BloscCodec

from gpm_to_voxels import accumulate_voxels, observation_time, read_values
from gpm_grid_interpolation import interpolate_isolated_gaps, ray_occupancy

# リポジトリ直下。どこから実行しても既定のパスがずれないようにする
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = str(REPO_ROOT / "data/raw/dpr/20200705/GPMCOR_DPR_2007050307_0440_036083_L2S_DD2_07A.h5")
TILE_DEGREES = 5
MAX_HEIGHT = 24_000
# FS/DSD/phase の値。百の位が0なら固体、1なら混相、2なら液体。255は欠損
PHASE_MISSING = 255


def solid_share(phase: np.ndarray) -> np.ndarray:
    """観測点ごとの雪の度合いを返す。雪は1、混相は0.5、雨は0、欠損はNaN。"""
    share = np.where(phase < 100, 1.0, np.where(phase < 200, 0.5, 0.0))
    return np.where(np.isfinite(phase) & (phase != PHASE_MISSING), share, np.nan)


def convective_share(precip_type: np.ndarray) -> np.ndarray:
    """柱ごとの対流性の度合いを返す。対流性は1、その他は0.5、層状性は0、無降水・欠損はNaN。

    FS/CSF/typePrecip は千万の位が大分類で、1が層状性、2が対流性、3がその他。負の値は無降水か欠損。
    """
    major = np.where(precip_type > 0, precip_type // 10_000_000, 0)
    share = np.where(major == 2, 1.0, np.where(major == 3, 0.5, np.where(major == 1, 0.0, np.nan)))
    return share


# 降水のある観測点について0〜1の割合を持たせる配列。キーは配列の名前、値は元の変数・配列名の接尾辞・定義の組
FRACTIONS = {
    "solidFraction": ("FS/DSD/phase", "solid",
                      "share of samples with a positive value that are solid (1), mixed (0.5) or liquid (0); -1 if undefined"),
    "convectiveFraction": ("FS/CSF/typePrecip", "convective",
                           "share of samples with a positive value whose column is convective (1), other (0.5) or stratiform (0); -1 if undefined"),
}


LEVELS = {
    "overview": {"dimensions": (10, 10, 24), "resolution": 0.5, "height_step": 1000},
    "detail": {"dimensions": (100, 100, 48), "resolution": 0.05, "height_step": 500},
}


def geographic_tiles(longitude, latitude):
    """+180度は-180度と同じタイルに入れる。欠損した座標は-1とする。"""
    valid = (np.isfinite(longitude) & np.isfinite(latitude)
             & (longitude >= -180) & (longitude <= 180)
             & (latitude >= -90) & (latitude < 90))
    normalized = np.where(valid, (longitude + 180) % 360 - 180, 0)
    x = np.floor((normalized + 180) / TILE_DEGREES).astype(int)
    y = np.floor((np.where(valid, latitude, 0) + 90) / TILE_DEGREES).astype(int)
    return normalized, np.where(valid, x + 72 * y, -1)


def tile_bounds(tile_id):
    x, y = tile_id % 72, tile_id // 72
    return {"west": x * TILE_DEGREES - 180, "south": y * TILE_DEGREES - 90,
            "east": (x + 1) * TILE_DEGREES - 180, "north": (y + 1) * TILE_DEGREES - 90,
            "minHeight": 0, "maxHeight": MAX_HEIGHT}


def swath_metadata(longitude, latitude, ids):
    """観測幅の両端にあるビームの中心を、4スキャンごとにつなぐ。欠損や位置の飛びがあれば、そこで区間を分ける。"""
    swaths, run = [], []

    def finish():
        if len(run) >= 2:
            indices = sorted(set(range(0, len(run), 4)) | {len(run) - 1})
            swaths.append([[round(float(v), 5) for v in run[i]] for i in indices])
        run.clear()

    for lon, lat, valid in zip(longitude, latitude, ids):
        if len(lon) < 2 or valid[0] < 0 or valid[-1] < 0:
            finish()
            continue
        row = np.array([lon[0], lat[0], lon[-1], lat[-1]])
        if run:
            previous = run[-1]
            dx = (row[[0, 2]] - previous[[0, 2]] + 180) % 360 - 180
            dx *= np.cos(np.deg2rad((row[[1, 3]] + previous[[1, 3]]) / 2))
            dy = row[[1, 3]] - previous[[1, 3]]
            if np.any(np.hypot(dx, dy) > 0.3):
                finish()
        run.append(row)
    finish()
    return swaths


def track_metadata(source, longitude, latitude, ids, focus_scan=0):
    """中心の軌道に、実際のスキャン時刻を対応させる。日付をまたぐ場合とミリ秒にも対応する。"""
    names = ("Year", "Month", "DayOfMonth", "Hour", "Minute", "Second")
    fields = [np.asarray(source[f"FS/ScanTime/{name}"]) for name in names]
    milliseconds = np.asarray(source["FS/ScanTime/MilliSecond"]) if "FS/ScanTime/MilliSecond" in source else np.zeros(longitude.shape[0])
    epochs = [datetime(*(int(field[i]) for field in fields), tzinfo=timezone.utc).timestamp()
              + float(milliseconds[i]) / 1000 for i in range(longitude.shape[0])]
    if any(b < a for a, b in zip(epochs, epochs[1:])):
        raise ValueError("スキャン時刻が逆転しています")
    indices = sorted(set(range(0, longitude.shape[0], 16)) | {longitude.shape[0] - 1})
    middle = longitude.shape[1] // 2
    valid = [i for i in indices if ids[i, middle] >= 0]
    return {
        "track": [[round(float(longitude[i, middle]), 5), round(float(latitude[i, middle]), 5)] for i in valid],
        "trackTiming": {
            "origin": datetime.fromtimestamp(epochs[0], timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "seconds": [round(epochs[i] - epochs[0], 3) for i in valid],
            "focusSeconds": round(epochs[focus_scan] - epochs[0], 3),
            "duration": round(epochs[-1] - epochs[0], 3),
        },
    }


def reflectivity_to_linear(values):
    """dBZを線形の反射因子Zへ変換する。負のdBZや0 dBZも有効な値として変換し、欠損はNaNのまま残す。"""
    return np.power(10.0, values / 10.0)


def convert_orbit(input_path: Path, output_dir: Path, variable="precipRate") -> dict:
    if variable not in ("precipRate", "zFactorFinal", "Dm"):
        raise ValueError(f"対応していない変数です: {variable}")
    reflectivity = variable == "zFactorFinal"
    diameter = variable == "Dm"
    variable_path = "FS/SLV/paramDSD" if diameter else f"FS/SLV/{variable}"
    output_dir.mkdir(parents=True, exist_ok=True)
    group = zarr.open_group(output_dir, mode="w", zarr_format=3)
    tiles = []
    sample_count = 0
    coverage = {name: {} for name in LEVELS}
    with h5py.File(input_path, "r") as source:
        latitude = read_values(source["FS/Latitude"])
        longitude, ids = geographic_tiles(read_values(source["FS/Longitude"]), latitude)
        rain = source[variable_path]
        heights = source["FS/PRE/height"]
        dual_reflectivity = reflectivity and rain.ndim == 4
        component_index = 1 if diameter else 0 if dual_reflectivity else None
        value_shape = rain.shape[:3] if component_index is not None else rain.shape
        if diameter and (rain.ndim != 4 or rain.shape[-1] != 2):
            raise ValueError("paramDSDは末尾軸にNwとDmの2成分が必要です")
        if dual_reflectivity and rain.shape[-1] != 2:
            raise ValueError("DPRのzFactorFinalは末尾軸にKuとKaの2成分が必要です")
        if value_shape != heights.shape or rain.shape[:2] != longitude.shape:
            raise ValueError("表示変数・高さ・緯度経度の配列の形が一致しません")
        all_ids = np.unique(ids[ids >= 0])
        arrays = {
            name: group.create_array(
                name, shape=(len(all_ids), *reversed(level["dimensions"])),
                chunks=(1, *reversed(level["dimensions"])), dtype="<f4", fill_value=-1,
                compressors=[BloscCodec(cname="zstd", clevel=5, shuffle="bitshuffle")],
                dimension_names=("tile", "height", "latitude", "longitude"),
                config={"write_empty_chunks": True},
            ) for name, level in LEVELS.items()
        }
        # 降水のある観測点に占める、雪と対流性の割合。描画で雨と雪、降水タイプを色分けするために使う。
        # 0〜1、未定義は-1。元の変数が無いファイルでは作らない
        fraction_sources = {key: source[path] for key, (path, _, _) in FRACTIONS.items() if path in source}
        fraction_arrays = {
            key: {
                name: group.create_array(
                    f"{name}_{FRACTIONS[key][1]}", shape=(len(all_ids), *reversed(level["dimensions"])),
                    chunks=(1, *reversed(level["dimensions"])), dtype="<f4", fill_value=-1,
                    compressors=[BloscCodec(cname="zstd", clevel=5, shuffle="bitshuffle")],
                    dimension_names=("tile", "height", "latitude", "longitude"),
                    config={"write_empty_chunks": True},
                ) for name, level in LEVELS.items()
            } for key in fraction_sources
        }
        surface = read_values(source["FS/SLV/precipRateNearSurface"])
        surface[(ids < 0) | (surface < 0)] = np.nan
        peak = np.unravel_index(np.nanargmax(surface), surface.shape)
        for position, tile_id in enumerate(all_ids):
            bounds = tile_bounds(int(tile_id))
            scans = np.flatnonzero((ids == tile_id).any(axis=1))
            grids = {name: (np.zeros(np.prod(level["dimensions"])),
                            np.zeros(np.prod(level["dimensions"]), dtype=np.int64))
                     for name, level in LEVELS.items()}
            fraction_grids = {key: {name: (np.zeros(np.prod(level["dimensions"])),
                                           np.zeros(np.prod(level["dimensions"]), dtype=np.int64))
                                    for name, level in LEVELS.items()}
                              for key in fraction_sources}
            for start in range(int(scans[0]), int(scans[-1]) + 1, 128):
                selection = slice(start, min(start + 128, int(scans[-1]) + 1))
                mask = ids[selection] == tile_id
                if not mask.any():
                    continue
                lon = longitude[selection][mask, None]
                lat = latitude[selection][mask, None]
                h = read_values(heights, selection)[mask][:, None, :]
                value_selection = ((selection, slice(None), slice(None), component_index)
                                   if component_index is not None else selection)
                r = read_values(rain, value_selection)[mask][:, None, :]
                if diameter:
                    r[r <= 0] = np.nan
                if reflectivity:
                    r = reflectivity_to_linear(r)
                shares = {}
                with np.errstate(invalid="ignore"):
                    if "solidFraction" in fraction_sources:
                        phase = fraction_sources["solidFraction"][selection][mask][:, None, :].astype(np.float64)
                        shares["solidFraction"] = np.where(r > 0, solid_share(phase), np.nan)
                    if "convectiveFraction" in fraction_sources:
                        # 降水タイプは柱ごとの値なので、同じ柱のすべての高さに同じ値を入れる
                        kind = fraction_sources["convectiveFraction"][selection][mask][:, None, None]
                        shares["convectiveFraction"] = np.where(r > 0, convective_share(kind.astype(np.int64)), np.nan)
                for name, level in LEVELS.items():
                    sums, counts = accumulate_voxels(
                        lon, lat, h, r, west=bounds["west"], south=bounds["south"],
                        resolution=level["resolution"], height_step=level["height_step"],
                        dimensions=level["dimensions"],
                    )
                    grids[name][0][:] += sums
                    grids[name][1][:] += counts
                    for key, share in shares.items():
                        sums, counts = accumulate_voxels(
                            lon, lat, h, np.broadcast_to(share, r.shape), west=bounds["west"],
                            south=bounds["south"], resolution=level["resolution"],
                            height_step=level["height_step"], dimensions=level["dimensions"],
                        )
                        fraction_grids[key][name][0][:] += sums
                        fraction_grids[key][name][1][:] += counts
            sample_count += int(grids["detail"][1].sum())
            # 無降水も観測範囲の一部なので保存する。3Dで描くかどうかはrainCellsで判定する。
            tile = {"id": str(tile_id), "index": len(tiles), "bounds": bounds, "levels": {}}
            for name, level in LEVELS.items():
                sums, counts = grids[name]
                observed = counts > 0
                values = np.full(sums.shape, -1, dtype="<f4")
                values[observed] = sums[observed] / counts[observed]
                arrays[name][len(tiles)] = values.reshape(tuple(reversed(level["dimensions"])))
                for key, arrays_by_level in fraction_arrays.items():
                    fraction_sums, fraction_counts = fraction_grids[key][name]
                    fraction = np.full(fraction_sums.shape, -1, dtype="<f4")
                    defined = fraction_counts > 0
                    fraction[defined] = fraction_sums[defined] / fraction_counts[defined]
                    arrays_by_level[name][len(tiles)] = fraction.reshape(tuple(reversed(level["dimensions"])))
                selected = ids == tile_id
                coverage[name][str(tile_id)] = ray_occupancy(
                    longitude[selected], latitude[selected], west=bounds["west"],
                    south=bounds["south"], resolution=level["resolution"],
                    dimensions=level["dimensions"],
                )
                tile["levels"][name] = {
                    "observedCells": int(observed.sum()),
                    "rainCells": int((values > 0).sum()),
                    "max": float(values.max()),
                }
            tiles.append(tile)
            if (position + 1) % 20 == 0:
                print(f"processed {position + 1}/{len(all_ids)} regions", flush=True)
        add_grid_interpolation(group, arrays, tiles, coverage, list(fraction_arrays.values()))
        track = track_metadata(source, longitude, latitude, ids, int(peak[0]))
        manifest = {
            "version": 3, "source": input_path.name, "variable": variable_path,
            "units": "mm" if diameter else "dBZ" if reflectivity else "mm/h",
            "valueEncoding": "linear-reflectivity" if reflectivity else "identity",
            "storageUnits": "mm" if diameter else "mm6/m3" if reflectivity else "mm/h",
            "dtype": "float32-le", "encoding": "blosc-zstd-bitshuffle", "order": "x-fastest", "noData": -1,
            "scanCount": longitude.shape[0], "rayCount": longitude.shape[1], "binCount": rain.shape[2],
            "validSamples": sample_count, "observedRegions": len(all_ids),
            "rainRegions": sum(tile["levels"]["detail"]["rainCells"] > 0 for tile in tiles),
            "maxHeight": MAX_HEIGHT, "tileDegrees": TILE_DEGREES,
            "levels": {name: {"dimensions": list(level["dimensions"]),
                              "resolution": {"longitude": level["resolution"], "latitude": level["resolution"],
                                             "height": level["height_step"]}}
                       for name, level in LEVELS.items()},
            "center": [float(longitude[peak]), float(latitude[peak])],
            "time": {"start": observation_time(source, 0), "end": observation_time(source, longitude.shape[0] - 1)},
            "aggregation": ("mean and interpolation in linear Z; display as 10*log10(Z) dBZ" if reflectivity
                            else "arithmetic mean of positive Dm estimates in mm; isolated grid gaps interpolated separately" if diameter
                            else "mean of all valid samples including zero; isolated grid gaps interpolated separately"),
            "interpolation": {
                "method": "inverse-distance-squared of four cardinal observed cells at the same height",
                "maxDistanceKm": 8,
                "eligibility": "no ray center in cell; all four neighbours valid; single pass, no extrapolation",
                "masks": {name: f"{name}_interpolated" for name in LEVELS},
                "maskValues": {"0": "not interpolated", "1": "interpolated; original value was -1"},
            },
            "positioning": "ray longitude/latitude shared by all bins; beam inclination not corrected",
            "max": max(tile["levels"]["detail"]["max"] for tile in tiles) if tiles else 0,
            "track": track["track"], "tiles": tiles, "trackTiming": track["trackTiming"],
            "swaths": swath_metadata(longitude, latitude, ids),
        }
        if reflectivity:
            manifest["max"] = float(10 * np.log10(manifest["max"])) if manifest["max"] > 0 else 0
            if dual_reflectivity:
                manifest.update(component="Ku", componentIndex=0)
        if diameter:
            manifest.update(component="Dm", componentIndex=1)
        for key in fraction_arrays:
            path, suffix, definition = FRACTIONS[key]
            manifest[key] = {
                "source": path,
                "arrays": {name: f"{name}_{suffix}" for name in LEVELS},
                "definition": definition,
            }
    for array in [*arrays.values(), *(a for levels in fraction_arrays.values() for a in levels.values())]:
        array.resize((len(tiles), *array.shape[1:]))
    group.attrs["gpm"] = manifest
    return manifest


def add_grid_interpolation(group, arrays, tiles, coverage, fraction_arrays=None):
    """タイルの境界や日付変更線の上でも同じ条件で補間し、元が欠損だった位置を記録する。

    雪の割合などの配列があれば、補間で埋めた格子には、同じ高さで上下左右にある格子の平均を入れる。
    fraction_arrays は、解像度名から配列への辞書のリスト。
    """
    by_id = {int(tile["id"]): tile for tile in tiles}
    for name, level in LEVELS.items():
        array = arrays[name]
        nx, ny, nz = level["dimensions"]
        masks = group.create_array(
            f"{name}_interpolated", shape=(len(tiles), nz, ny, nx),
            chunks=(1, nz, ny, nx), dtype="uint8", fill_value=0,
            compressors=[BloscCodec(cname="zstd", clevel=5, shuffle="bitshuffle")],
            dimension_names=("tile", "height", "latitude", "longitude"),
            config={"write_empty_chunks": True},
        )
        pending = []
        for tile in tiles:
            values = np.asarray(array[tile["index"]])
            padded = np.pad(values, ((0, 0), (1, 1), (1, 1)), constant_values=-1)
            x, y = int(tile["id"]) % 72, int(tile["id"]) // 72
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                neighbour = by_id.get((x + dx) % 72 + 72 * (y + dy)) if 0 <= y + dy < 36 else None
                if neighbour is None:
                    continue
                adjacent = np.asarray(array[neighbour["index"]])
                if dx:
                    padded[:, 1:-1, 0 if dx < 0 else -1] = adjacent[:, :, -1 if dx < 0 else 0]
                else:
                    padded[:, 0 if dy < 0 else -1, 1:-1] = adjacent[:, -1 if dy < 0 else 0, :]
            filled, mask = interpolate_isolated_gaps(
                padded, coverage[name][tile["id"]], south=tile["bounds"]["south"],
                resolution=level["resolution"],
            )
            # 補間した値を別の補間に使わないよう、全タイルの判定が済むまで書き戻さない。
            pending.append((tile, mask, filled[mask]))
        for tile, mask, estimates in pending:
            values = np.asarray(array[tile["index"]])
            values[mask] = estimates
            array[tile["index"]] = values
            masks[tile["index"]] = mask.astype(np.uint8)
            for levels in fraction_arrays or []:
                levels[name][tile["index"]] = fill_solid_share(np.asarray(levels[name][tile["index"]]), mask)
            tile["levels"][name]["interpolatedCells"] = int(mask.sum())
            tile["levels"][name]["rainCells"] = int((values > 0).sum())
            tile["levels"][name]["max"] = float(values.max())


def fill_solid_share(shares: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """補間で埋めた格子の雪の割合を、同じ高さで上下左右にあり、値が定義されている格子の平均にする。"""
    padded = np.pad(shares, ((0, 0), (1, 1), (1, 1)), constant_values=-1)
    neighbours = np.stack([padded[:, :-2, 1:-1], padded[:, 2:, 1:-1], padded[:, 1:-1, :-2], padded[:, 1:-1, 2:]])
    defined = neighbours >= 0
    count = defined.sum(axis=0)
    mean = np.where(defined, neighbours, 0).sum(axis=0) / np.maximum(count, 1)
    result = shares.copy()
    target = mask & (count > 0)
    result[target] = mean[target]
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", default=DEFAULT_INPUT)
    parser.add_argument("--variable", choices=("precipRate", "zFactorFinal", "Dm"), default="precipRate")
    parser.add_argument("--output")
    args = parser.parse_args()
    if args.output is None:
        args.output = str(REPO_ROOT / f"app/public/data/kyushu-20200705/{args.variable}.zarr")
    result = convert_orbit(Path(args.input), Path(args.output), args.variable)
    print(f"saved: {args.output}, scans={result['scanCount']}, rainy regions={result['rainRegions']}, valid samples={result['validSamples']:,}")
