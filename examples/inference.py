import numpy as np


def score(quality, latency):
    speed = 1 / latency
    speed = speed / speed.max()
    total = 0.7 * quality + 0.3 * speed
    return total / total.sum()
