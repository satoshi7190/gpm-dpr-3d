"""反射強度の欠損・単位・平均の扱いを、既知の値で変換から保存まで確かめる。"""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import h5py
import numpy as np
import zarr

from gpm_orbit_to_voxels import convert_orbit, reflectivity_to_linear


class ReflectivityTest(unittest.TestCase):
    def test_negative_and_zero_dbz(self):
        actual = reflectivity_to_linear(np.array([-10.0, 0.0, 20.0, np.nan]))
        np.testing.assert_allclose(actual[:3], [0.1, 1.0, 100.0])
        self.assertTrue(np.isnan(actual[3]))

    def test_conversion_averages_linear_z_and_excludes_missing(self):
        # プロジェクト内だけにテスト用ファイルを作る。
        with TemporaryDirectory(prefix=".reflectivity-test-", dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            source = root / "input.nc"
            with h5py.File(source, "w") as f:
                f["FS/Latitude"] = np.full((2, 2), 0.01)
                f["FS/Longitude"] = np.full((2, 2), 0.01)
                f["FS/PRE/height"] = np.broadcast_to([1000, 1500], (2, 2, 2))
                d = f.create_dataset("FS/SLV/zFactorFinal", data=np.array([
                    [[-10, 0], [20, -9999.9]],
                    [[10, 20], [0, -9999.9]],
                ], dtype="float32"))
                d.attrs["_FillValue"] = np.float32(-9999.9)
                dm = np.array([[[0.5, 1], [1.5, 0]], [[2.5, 3], [-9999.9, -2]]], dtype="float32")
                dsd = f.create_dataset("FS/SLV/paramDSD", data=np.stack([np.full_like(dm, 40), dm], axis=-1))
                dsd.attrs["_FillValue"] = np.float32(-9999.9)
                f["FS/SLV/precipRateNearSurface"] = np.ones((2, 2))
                for name, value in {"Year": 2026, "Month": 9, "DayOfMonth": 18,
                                    "Hour": 0, "Minute": 30, "Second": 0}.items():
                    f[f"FS/ScanTime/{name}"] = [value, value]
            destination = root / "reflectivity.zarr"
            manifest = convert_orbit(source, destination, "zFactorFinal")
            group = zarr.open_group(destination, mode="r")
            detail = np.asarray(group["detail"][0])
            self.assertAlmostEqual(float(detail[2, 0, 0]), 27.775, places=4)
            self.assertAlmostEqual(float(detail[3, 0, 0]), 50.5, places=4)
            self.assertEqual(detail[0, 0, 0], -1, "欠損を0 dBZにしない")
            self.assertEqual(manifest["validSamples"], 6)
            self.assertEqual(manifest["variable"], "FS/SLV/zFactorFinal")
            self.assertEqual(manifest["units"], "dBZ")
            self.assertEqual(manifest["valueEncoding"], "linear-reflectivity")
            self.assertAlmostEqual(manifest["max"], 10 * np.log10(50.5), places=5)
            self.assertEqual(group.attrs["gpm"], manifest)
            # 二周波DPRは末尾の軸が[Ku, Ka]。Kaに別の値を入れても混ざらず、Kuだけのときと一致する。
            with h5py.File(source, "r+") as f:
                ku = f["FS/SLV/zFactorFinal"][...]
                del f["FS/SLV/zFactorFinal"]
                dual = f.create_dataset("FS/SLV/zFactorFinal", data=np.stack([
                    ku, np.full_like(ku, 55),
                ], axis=-1))
                dual.attrs["_FillValue"] = np.float32(-9999.9)
            dual_destination = root / "dual.zarr"
            dual_manifest = convert_orbit(source, dual_destination, "zFactorFinal")
            dual_group = zarr.open_group(dual_destination, mode="r")
            np.testing.assert_array_equal(dual_group["detail"][0], detail)
            self.assertEqual(dual_manifest["component"], "Ku")
            self.assertEqual(dual_manifest["componentIndex"], 0)
            self.assertEqual(dual_manifest["validSamples"], 6)
            dm_destination = root / "dm.zarr"
            dm_manifest = convert_orbit(source, dm_destination, "Dm")
            dm_group = zarr.open_group(dm_destination, mode="r")
            dm_values = np.asarray(dm_group["detail"][0])
            self.assertAlmostEqual(float(dm_values[2, 0, 0]), 1.5, places=5)
            self.assertAlmostEqual(float(dm_values[3, 0, 0]), 2.0, places=5)
            self.assertEqual(dm_values[0, 0, 0], -1)
            self.assertEqual(dm_manifest["validSamples"], 5, "欠損・0・負の粒径を平均に含めない")
            self.assertEqual(dm_manifest["variable"], "FS/SLV/paramDSD")
            self.assertEqual(dm_manifest["component"], "Dm")
            self.assertEqual(dm_manifest["componentIndex"], 1, "Nw成分を選ばない")
            self.assertEqual(dm_manifest["units"], "mm")
            self.assertEqual(dm_manifest["valueEncoding"], "identity")
            self.assertEqual(dm_manifest["max"], 2.0)


if __name__ == "__main__":
    unittest.main()
