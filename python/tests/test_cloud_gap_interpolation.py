import unittest

import numpy as np

from cloud_gap_interpolation import fill_small_cloud_gaps


class CloudGapTest(unittest.TestCase):
    def fill(self, values, step=0.036):
        return fill_small_cloud_gaps(values, np.arange(values.shape[1]) * step + 129,
                                    np.arange(values.shape[0]) * step + 31)

    def test_small_holes_preserve_observations(self):
        values = np.full((25, 25), 250, dtype=np.float32)
        values[5, 5] = -9999
        values[10:13, 10:13] = -9999
        values[18, 18] = np.nan
        original = values.copy()
        result, filled = self.fill(values, step=0.03)
        self.assertEqual(filled.sum(), 11)
        np.testing.assert_array_equal(result, np.full_like(result, 250))
        np.testing.assert_array_equal(values, original)

    def test_large_and_boundary_connected_gaps_remain(self):
        values = np.full((30, 30), 260, dtype=np.float32)
        values[8:11, 8:12] = -9999  # 12 pixels
        values[:3, 20] = -9999
        values[1, 21] = -9999  # diagonally connected to the boundary
        # Ten diagonally connected pixels must not be treated as isolated holes.
        for i in range(10): values[17 + i, 2 + i] = -9999
        result, filled = self.fill(values)
        self.assertFalse(filled.any())
        np.testing.assert_array_equal(result, values)

    def test_no_distant_or_one_sided_extrapolation(self):
        values = np.full((15, 15), 260, dtype=np.float32)
        values[7, 7] = -9999
        result, filled = self.fill(values, step=0.1)
        self.assertFalse(filled.any())
        self.assertEqual(result[7, 7], -9999)

    def test_weighted_mean_not_zero_and_no_smoothing_of_good_cells(self):
        values = np.tile(np.arange(15, dtype=np.float32) + 240, (15, 1))
        values[7, 7] = -9999
        result, filled = self.fill(values)
        self.assertAlmostEqual(float(result[7, 7]), 247, places=4)
        np.testing.assert_array_equal(result[~filled], values[~filled])

    def test_filled_values_are_not_reused(self):
        values = np.full((25, 25), 250, dtype=np.float32)
        values[10:13, 10:13] = -9999
        result, filled = self.fill(values, step=0.04)
        self.assertTrue(filled.any())
        # 元の上下の観測点までは8 kmを超える。周りが埋まっても、中心は補間し直さない。
        self.assertFalse(filled[11, 11])
        self.assertEqual(result[11, 11], -9999)


if __name__ == '__main__':
    unittest.main()
