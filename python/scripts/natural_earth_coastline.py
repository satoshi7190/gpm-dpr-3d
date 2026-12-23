"""Natural Earthの海岸線を、Web表示用のGeoJSONに変換する。

- 寄って見るときの海岸線は、観測事例の周りを1:10m、それ以外の世界全体を1:50mにして
  1つのファイルにまとめる。1:10mを世界全体で使うと、ファイルが大きくなりすぎる。
- 1:110mの海岸線は、地球全体を引いて見るときに使うので、世界全体を書き出す。

元のシェープファイルはCartopyの仕組みでNatural Earthから取得し、
data/raw/naturalearth/ に保存する。Natural Earthはパブリックドメイン。
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cartopy
from cartopy.io import shapereader
from shapely.geometry import box, mapping
from shapely.geometry.base import BaseGeometry
from shapely.ops import unary_union

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RAW = REPO_ROOT / "data" / "raw" / "naturalearth"
DEFAULT_OUTPUT = REPO_ROOT / "app" / "public" / "data" / "coastline"

# 観測事例を含み、その周りを見回したときに画面に入る範囲。西経・南緯は負の値。
REGIONS = (
    # 東アジア。日本の周りの事例と台風11号・ヒンナムノー。北海道まで含める
    (115.0, 15.0, 150.0, 47.0),
    # 北米の東側。ハリケーン・アイダ、アーカンソー、東海岸の吹雪
    (-100.0, 18.0, -60.0, 48.0),
)


def round_coordinates(value, digits: int):
    """座標の桁を落として容量を減らす。小数3桁で約100 m。"""
    if isinstance(value, (list, tuple)):
        if value and isinstance(value[0], (int, float)):
            return [round(v, digits) for v in value]
        return [round_coordinates(v, digits) for v in value]
    return value


def load_lines(resolution: str) -> list[BaseGeometry]:
    path = shapereader.natural_earth(
        resolution=resolution, category="physical", name="coastline"
    )
    return list(shapereader.Reader(path).geometries())


def write_geojson(
    lines: list[BaseGeometry], output: Path, digits: int, tolerance: float
) -> None:
    features = []
    for line in lines:
        if line.is_empty:
            continue
        if tolerance > 0:
            line = line.simplify(tolerance, preserve_topology=False)
            if line.is_empty:
                continue
        geometry = mapping(line)
        geometry = {
            "type": geometry["type"],
            "coordinates": round_coordinates(geometry["coordinates"], digits),
        }
        features.append({"type": "Feature", "properties": {}, "geometry": geometry})
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        json.dumps(
            {"type": "FeatureCollection", "features": features},
            ensure_ascii=False,
            separators=(",", ":"),
        )
    )
    print(f"{output}: {len(features)} 本, {output.stat().st_size / 1024:.0f} KB")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    # Cartopyの既定の保存先はホームディレクトリなので、プロジェクト内へ向ける
    cartopy.config["data_dir"] = str(args.raw_dir)

    regions = [box(*region) for region in REGIONS]
    lines = load_lines("10m")
    detail = [line.intersection(region) for region in regions for line in lines]
    # 範囲の外で線が途切れないよう、残りを1:50mで埋める
    covered = unary_union(regions)
    detail += [line.difference(covered) for line in load_lines("50m")]
    write_geojson(detail, args.output_dir / "coastline-10m.geojson", 3, 0.002)
    # 世界全体は引いて見るときだけ使うので、少し間引く
    write_geojson(load_lines("110m"), args.output_dir / "coastline-110m.geojson", 2, 0.05)


if __name__ == "__main__":
    main()
