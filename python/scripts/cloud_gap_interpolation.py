"""MERGIRの小さな閉じた欠損だけを、元の観測値から一度だけ補間する。"""
from __future__ import annotations

import numpy as np
from rasterio.features import sieve

MAX_GAP_PIXELS = 9
MAX_DISTANCE_KM = 8.0
SEARCH_RADIUS = 2
INTERPOLATION = {
    "method": "inverse-distance-squared from original valid neighbours",
    "maxGapPixels": MAX_GAP_PIXELS,
    "connectivity": 8,
    "maxDistanceKm": MAX_DISTANCE_KM,
    "searchRadiusPixels": SEARCH_RADIUS,
    "support": "at least four neighbours, with support left, right, above and below",
    "edges": "preserved; no wrap or extrapolation",
    "passes": 1,
    "grid": "original latitude-longitude grid before reprojection",
}


def fill_small_cloud_gaps(values, longitude, latitude):
    """補間した配列と、補間した画素のマスクを返す。入力の配列と元の有効値は書き換えない。"""
    values = np.asarray(values)
    longitude, latitude = np.asarray(longitude), np.asarray(latitude)
    if values.shape != (len(latitude), len(longitude)) or min(values.shape) < 3:
        raise ValueError("緯度経度と値の形が一致した、3×3以上の格子が必要です")
    if not (np.all(np.isfinite(longitude)) and np.all(np.isfinite(latitude))
            and np.all(np.diff(longitude) > 0) and np.all(np.diff(latitude) > 0)):
        raise ValueError("緯度経度は有限の値を昇順に並べて指定してください")
    valid = np.isfinite(values) & (values > 0)
    missing = ~valid
    filled = np.zeros(values.shape, dtype=bool)
    result = values.astype(np.float32, copy=True)
    if not missing.any():
        return result, filled

    # 外周を欠損として周りの欠損とつなぎ、画像の端に接する穴を小さな欠損から外す。
    regions = missing.astype(np.uint8)
    regions[[0, -1], :] = 1
    regions[:, [0, -1]] = 1
    small = missing & (sieve(regions, size=MAX_GAP_PIXELS + 1, connectivity=8) == 0)
    small[[0, -1], :] = False
    small[:, [0, -1]] = False
    y, x = np.nonzero(small)
    del regions, small
    total, weight = np.zeros(len(y)), np.zeros(len(y))
    count = np.zeros(len(y), dtype=np.uint8)
    sides = np.zeros(len(y), dtype=np.uint8)
    km_per_degree = np.pi * 6371.0088 / 180
    for dy in range(-SEARCH_RADIUS, SEARCH_RADIUS + 1):
        for dx in range(-SEARCH_RADIUS, SEARCH_RADIUS + 1):
            if dx == dy == 0:
                continue
            ny, nx = y + dy, x + dx
            inside = (ny >= 0) & (ny < values.shape[0]) & (nx >= 0) & (nx < values.shape[1])
            indices = np.flatnonzero(inside)
            indices = indices[valid[ny[indices], nx[indices]]]
            a, b = ny[indices], nx[indices]
            mean_lat = (latitude[a] + latitude[y[indices]]) / 2
            dist2 = ((longitude[b] - longitude[x[indices]]) * np.cos(np.deg2rad(mean_lat))) ** 2
            dist2 += (latitude[a] - latitude[y[indices]]) ** 2
            dist2 *= km_per_degree ** 2
            close = (dist2 > 0) & (dist2 <= MAX_DISTANCE_KM ** 2)
            indices, a, b, dist2 = indices[close], a[close], b[close], dist2[close]
            w = 1 / dist2
            total[indices] += values[a, b] * w
            weight[indices] += w
            count[indices] += 1
            sides[indices] |= (1 if dx < 0 else 2 if dx > 0 else 0) | (4 if dy < 0 else 8 if dy > 0 else 0)
    eligible = (count >= 4) & (sides == 15) & (weight > 0)
    result[y[eligible], x[eligible]] = total[eligible] / weight[eligible]
    filled[y[eligible], x[eligible]] = True
    return result, filled
