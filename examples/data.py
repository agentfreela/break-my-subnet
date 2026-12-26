import numpy as np


def score(rows, quality):
    good = np.where(quality > 0.3, quality, 0)
    points = rows * good
    return points / points.sum()
