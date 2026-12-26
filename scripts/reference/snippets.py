import math

import numpy as np


def weighted_sum(quality, latency):
    speed = 1 / latency
    speed = speed / speed.max()
    total = 0.6 * quality + 0.4 * speed
    return total / total.sum()


def log_volume(volume, quality):
    return np.log1p(volume) * np.where(quality > 0.6, quality, 0)


def rank_decay(quality):
    order = np.argsort(quality)[::-1]
    weights = np.zeros(len(quality))
    for place, uid in enumerate(order):
        weights[uid] = 0.5 ** place
    return weights


def winner_takes_all(quality, previous):
    smooth = 0.9 * previous + 0.1 * quality
    out = np.zeros_like(smooth)
    out[np.argmax(smooth)] = 1.0
    return out


def softmax_by_hand(quality):
    e = np.exp((quality - np.max(quality)) / 0.05)
    return e / e.sum()


def masks(quality, latency, volume):
    ok = (quality >= 0.5) & (latency < 3)
    bad = ~ok | (volume <= np.median(volume) * 0.5)
    score = quality.copy()
    score[bad] = 0
    score[ok] *= 2
    return score


def median_and_spread(volume):
    z = (volume - volume.mean()) / (volume.std() + 1e-9)
    return np.clip(z, -1, 1) + 1


def percentiles(latency):
    low, high = np.percentile(latency, [10, 90])
    return 1 - (np.clip(latency, low, high) - low) / (high - low)


def quantile_gate(quality):
    return np.where(quality >= np.quantile(quality, 0.75), quality, quality * 0.1)


def by_loop(quality, latency):
    scores = []
    for q, t in zip(quality, latency):
        if q < 0.4:
            scores.append(0)
        elif t > 2:
            scores.append(q / 2)
        else:
            scores.append(q)
    return scores


def by_comprehension(quality, latency):
    fastest = min(latency)
    return [q * (fastest / t) ** 0.5 for q, t in zip(quality, latency)]


def inner_function(quality, volume):
    def bonus(v, base=1000):
        return min(v / base, 1.5)
    return np.array([q * bonus(v) for q, v in zip(quality, volume)])


def lambdas(quality):
    curve = lambda x, power=3: x ** power
    return np.array(list(map(curve, quality)))


def sorted_by_key(quality, latency):
    ranked = sorted(range(len(quality)), key=lambda i: (-round(quality[i], 1), latency[i]))
    scores = [0.0] * len(quality)
    for place, uid in enumerate(ranked[:4]):
        scores[uid] = 1 / (place + 1)
    return scores


def dict_of_groups(copies, quality):
    totals = {}
    for c, q in zip(copies, quality):
        totals[int(c)] = totals.get(int(c), 0) + q
    return np.array([q / totals[int(c)] for c, q in zip(copies, quality)])


def unique_counts(copies, quality):
    values, inverse, counts = np.unique(copies, return_inverse=True, return_counts=True)
    return quality / counts[inverse]


def integers(volume):
    blocks = volume // 300
    rest = volume % 300
    return blocks + rest / 300


def integer_array(quality):
    ranks = np.argsort(np.argsort(quality))
    halves = ranks // 2
    halves[0] = 2.9
    return halves + ranks * 0.1


def augmented(quality, latency):
    score = quality.copy()
    score += 1
    score *= quality
    score -= 0.1
    score /= latency
    score **= 2
    return score


def scalar_math(quality, latency):
    out = []
    for q, t in zip(quality, latency):
        out.append(math.exp(-t) * math.sqrt(q) + math.log(1 + q) + math.tanh(t) + math.floor(t) + abs(-q))
    return out


def rounding(quality, latency):
    return np.round(quality, 1) + np.round(latency * 2) + np.array([round(q, 2) for q in quality])


def norms(quality, volume):
    a = quality / np.linalg.norm(quality)
    b = volume / np.linalg.norm(volume, 1)
    return a + b + np.linalg.norm(quality, np.inf)


def cumulative(quality):
    order = np.sort(quality)
    return np.cumsum(order) + np.flip(order) + np.concatenate([[0], np.diff(order)])


def slices(quality):
    out = np.zeros(len(quality))
    out[1:-1] = quality[2:]  - quality[:-2]
    out[::3] += 1
    out[-1] = quality[-2]
    return out


def nan_handling(quality, latency):
    x = np.where(latency > 2, np.nan, quality)
    y = np.nan_to_num(x, nan=0.25)
    return y + np.nanmean(x) + np.isnan(x)


def while_loop(quality):
    k = 0
    limit = 0.1
    while limit < 0.8:
        limit += 0.13
        k += 1
        if k == 3:
            continue
        if k > 4:
            break
    return quality * k + limit


def tie_break(quality, latency):
    best = quality.max()
    tied = quality >= best - 0.05
    return np.where(tied, 1.0 / latency, 0.0)


def chained(quality):
    return [1 if 0.3 < q <= 0.7 else (2 if q > 0.7 else 0) for q in quality]


def average_weights(quality, volume):
    level = np.average(quality, weights=volume)
    return np.maximum(quality - level, 0) + np.minimum(quality, level)


def tuples(quality, latency):
    pairs = [(q, t) for q, t in zip(quality, latency) if q > 0.2]
    kept, times = zip(*pairs)
    a, b = quality + max(kept), latency + min(times)
    x, (y, z) = 1, (2, 3)
    return a * x + b * y * z


def any_all(quality, latency):
    if np.any(quality > 0.99) or not np.all(latency > 0):
        return quality * 0
    if (quality > 0.1).sum() > 2 and np.count_nonzero(latency > 1) >= 1:
        return quality + 1
    return quality


def recursion(quality):
    def fact(n):
        return 1 if n <= 1 else n * fact(n - 1)
    return quality * fact(5) / 100


def try_except(quality):
    try:
        x = 1 / 0
    except ZeroDivisionError:
        x = 0.5
    return quality * x


def sums(quality, volume):
    return quality / sum(quality) + volume / float(np.sum(volume)) + len(volume) + quality.dot(volume) / 1000


def sign_and_powers(quality):
    x = quality - 0.5
    return np.sign(x) * np.abs(x) ** 0.5 + np.power(quality, 2) + np.square(x) - (-x) ** 2


def bool_arithmetic(quality, latency):
    a = quality > 0.5
    b = latency > 1
    return (a + b) * 1 + (a * b) * 2 + (a ^ b) * 4 + a.astype(float) + a.sum()


def linspace_full(quality):
    n = quality.size
    return np.linspace(0, 1, n) + np.full(n, 0.2) + np.arange(n) * 0.5 + np.ones(quality.shape[0])


def precedence(quality):
    return -quality ** 2 + 2 ** -1 + 7 % 4 * 2 - 9 // 2 + (not 0) + (3 & 1 | 4)


def divide_by_total(quality):
    kept = np.where(quality > 5, quality, 0)
    return kept / kept.sum()


def crash_scalar(quality):
    total = sum(1 for q in quality if q > 5)
    return [1 / total for q in quality]


def crash_empty(quality):
    return quality / np.max(quality[quality > 5])


def crash_index(quality):
    return quality * quality[len(quality)]


def crash_log(quality):
    return [math.log(q - q) for q in quality]


def one_miner(quality: float, latency: float, copies: int) -> float:
    if quality < 0.4:
        return 0.0
    speed = max(0, 1 - latency / 5)
    return (0.8 * quality + 0.2 * speed) / copies


def one_miner_steps(quality: float, volume: float) -> float:
    score = 0
    for limit, points in [(0.3, 1), (0.6, 2), (0.9, 4)]:
        if quality >= limit:
            score += points
    return score * min(1, volume / 1000)
