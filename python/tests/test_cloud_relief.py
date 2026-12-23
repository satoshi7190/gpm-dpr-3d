import unittest

import numpy as np

from merg_to_cloud_relief import TILE, block_mean, cloud_top_height, surface_temperature, tile_level


class CloudTopHeightTest(unittest.TestCase):
    def test_height_from_temperature(self):
        # 地表300 K、輝度温度235 Kなら、差65 K÷6.5 K/kmで10 km
        heights = cloud_top_height(np.array([235.0], np.float32), 300.0)
        self.assertAlmostEqual(float(heights[0]), 10000.0, places=1)

    def test_clear_and_missing_are_zero(self):
        # 雲なしの暖かい画素、欠損、負の埋め値はすべて0
        heights = cloud_top_height(np.array([290.0, np.nan, -1.0], np.float32), 300.0)
        self.assertEqual(heights.tolist(), [0.0, 0.0, 0.0])

    def test_height_is_capped_to_one_byte(self):
        heights = cloud_top_height(np.array([150.0], np.float32), 300.0)
        self.assertEqual(float(heights[0]), 255 * 64)

    def test_block_mean_drops_remainder(self):
        values = np.arange(15, dtype=np.float32).reshape(3, 5)
        self.assertEqual(block_mean(values, 2).tolist(), [[3.0, 5.0]])

    def test_surface_temperature_by_latitude(self):
        temperatures = surface_temperature(np.array([0.0, 60.0, -60.0]))
        self.assertAlmostEqual(float(temperatures[0]), 300.0)
        self.assertAlmostEqual(float(temperatures[1]), 279.75)
        self.assertAlmostEqual(float(temperatures[1]), float(temperatures[2]))


class TileLevelTest(unittest.TestCase):
    def test_tiles_overlap_neighbors_and_wrap_east(self):
        # 300×10の格子は、列2枚・行1枚のタイルになる
        heights = (np.arange(300 * 10).reshape(10, 300) % 200 + 1).astype(np.uint8)
        tiles, occupied = tile_level(heights)
        self.assertEqual(tiles.shape, (1, 2, TILE + 1, TILE + 1))
        self.assertEqual(occupied, [0, 1])
        # 西のタイルの東端の列は、東のタイルの西端の列と同じ
        np.testing.assert_array_equal(tiles[0, 0, :10, TILE], tiles[0, 1, :10, 0])
        # 東のタイルは、格子の東端の次の列に、日付変更線の向こうの最初の列を持つ
        np.testing.assert_array_equal(tiles[0, 1, :10, 300 - TILE], heights[:, 0])
        # 格子の外は雲なし
        self.assertEqual(int(tiles[0, 1, :10, 300 - TILE + 1 :].max()), 0)
        self.assertEqual(int(tiles[0, :, 10:].max()), 0)


if __name__ == "__main__":
    unittest.main()
