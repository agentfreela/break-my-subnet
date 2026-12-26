import numpy as np


def update(self, accuracy):
    self.scores = 0.9 * self.scores + 0.1 * accuracy
    best = np.argsort(-self.scores)[:3]
    weights = np.zeros(len(self.scores))
    weights[best] = [0.6, 0.3, 0.1]
    return weights
