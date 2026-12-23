"""観測点を格子にまとめたときにできる孤立した空白だけを、同じ高さの隣のセルから補間する。"""
import numpy as np


def ray_occupancy(longitude, latitude, *, west, south, resolution, dimensions):
    """降水の値が有効かどうかに関係なく、観測点の中心が入った水平セルを記録する。"""
    nx, ny, _ = dimensions
    x = np.floor((longitude - west) / resolution).astype(int)
    y = np.floor((latitude - south) / resolution).astype(int)
    occupied = np.zeros((ny, nx), dtype=bool)
    valid = (x >= 0) & (x < nx) & (y >= 0) & (y < ny)
    occupied[y[valid], x[valid]] = True
    return occupied


def interpolate_isolated_gaps(padded, occupied, *, south, resolution,
                              max_distance_km=8.0):
    """周囲に1セルずつ余白を付けた(z,y,x)の配列を、水平方向に1回だけ補間する。

    補間した値は次の補間に使わない。対象は、観測点の中心が入っておらず、
    東西南北のすべてに同じ高さの有効な値があるセルだけ。
    隣のセルの中心まで8 km以内のときに限るので、格子の粗い概観は補間しない。
    距離の逆二乗で重みを付け、0 mm/hの値も含めて平均する。観測値は書き換えない。
    """
    values = padded[:, 1:-1, 1:-1].copy()
    neighbours = np.stack((padded[:, 1:-1, :-2], padded[:, 1:-1, 2:],
                           padded[:, :-2, 1:-1], padded[:, 2:, 1:-1]))
    dy = np.deg2rad(resolution) * 6371.0088
    lat = south + (np.arange(occupied.shape[0]) + 0.5) * resolution
    dx = dy * np.cos(np.deg2rad(lat))
    nearby = (dy <= max_distance_km) & (dx > 0) & (dx <= max_distance_km)
    mask = ((values == -1) & ~occupied[None, :, :]
            & np.all(np.isfinite(neighbours) & (neighbours >= 0), axis=0)
            & nearby[None, :, None])
    # 東西の2点は中心から同じ距離にあり、南北の2点どうしも同じ距離にある。
    wx = 1 / np.maximum(dx, 1e-6) ** 2
    wy = 1 / dy ** 2
    estimates = ((neighbours[0] + neighbours[1]) * wx[None, :, None]
                 + (neighbours[2] + neighbours[3]) * wy) / (2 * wx[None, :, None] + 2 * wy)
    values[mask] = estimates[mask]
    return values, mask
