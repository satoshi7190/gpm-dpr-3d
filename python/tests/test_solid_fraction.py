"""雪の割合の求め方を、既知の値で確かめる。"""
import unittest

import numpy as np

from gpm_orbit_to_voxels import fill_solid_share, solid_share


class SolidFractionTest(unittest.TestCase):
    def test_phase_classes(self):
        # 百の位が0なら雪、1なら混相、2なら雨。255は欠損
        actual = solid_share(np.array([50.0, 99.0, 100.0, 150.0, 200.0, 216.0, 255.0, np.nan]))
        np.testing.assert_allclose(actual[:6], [1.0, 1.0, 0.5, 0.5, 0.0, 0.0])
        self.assertTrue(np.isnan(actual[6]))
        self.assertTrue(np.isnan(actual[7]))

    def test_interpolated_cells_take_mean_of_defined_neighbours(self):
        shares = np.full((1, 3, 3), -1.0, dtype=np.float32)
        shares[0, 0, 1] = 1.0  # 上
        shares[0, 1, 0] = 0.0  # 左
        shares[0, 1, 2] = -1.0  # 右は未定義なので平均に含めない
        mask = np.zeros_like(shares, dtype=bool)
        mask[0, 1, 1] = True
        actual = fill_solid_share(shares, mask)
        self.assertAlmostEqual(float(actual[0, 1, 1]), 0.5)
        # 補間していない格子は変えない
        np.testing.assert_array_equal(actual[~mask], shares[~mask])

    def test_interpolated_cell_without_defined_neighbours_stays_undefined(self):
        shares = np.full((1, 3, 3), -1.0, dtype=np.float32)
        mask = np.zeros_like(shares, dtype=bool)
        mask[0, 1, 1] = True
        self.assertEqual(float(fill_solid_share(shares, mask)[0, 1, 1]), -1.0)


if __name__ == "__main__":
    unittest.main()
