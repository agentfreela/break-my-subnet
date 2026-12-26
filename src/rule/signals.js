export const SIGNALS = Object.freeze({
  quality: {
    label: 'Quality',
    meaning: 'Share of checked answers that passed, 0 to 1',
    aliases: ['accuracy', 'accuracies', 'acc', 'correct', 'correctness', 'qualities', 'similarity', 'similarities', 'relevance',
      'success', 'success_rate', 'pass_rate', 'validity', 'valid', 'f1', 'reward', 'rewards', 'grade', 'grades', 'performance'],
  },
  latency: {
    label: 'Response time',
    meaning: 'Average response time, in seconds',
    aliases: ['latencies', 'response_time', 'response_times', 'process_time', 'process_times', 'time', 'times', 'elapsed',
      'delay', 'delays', 'duration', 'durations', 'seconds', 'speed_seconds', 'ttft', 'time_taken'],
  },
  volume: {
    label: 'Volume',
    meaning: 'Items delivered this round: rows, tokens or requests',
    aliases: ['volumes', 'rows', 'row_count', 'items', 'item_count', 'count', 'counts', 'tokens', 'token_count', 'requests',
      'request_count', 'throughput', 'amount', 'data_size', 'bytes', 'size', 'sizes', 'contribution', 'contributions', 'completed'],
  },
  copies: {
    label: 'Identical answers',
    meaning: 'How many accounts sent this same answer, 1 when it is unique',
    aliases: ['copy_count', 'duplicates', 'duplicate_count', 'dup_count', 'dupes', 'clones', 'same_answer', 'group_size', 'cluster_size'],
  },
  uptime: {
    label: 'Uptime',
    meaning: 'Share of requests that got an answer, 0 to 1',
    aliases: ['availability', 'response_rate', 'answered', 'online', 'liveness', 'completion_rate'],
  },
  age: {
    label: 'Age',
    meaning: 'Rounds since the miner registered',
    aliases: ['ages', 'epochs', 'epochs_alive', 'tenure', 'seniority', 'rounds', 'age_epochs'],
  },
  previous: {
    label: 'Last score',
    meaning: 'The score this validator gave last round',
    aliases: ['prev', 'prev_scores', 'previous_scores', 'previous_score', 'prev_score', 'old_scores', 'last_scores', 'last_score',
      'history', 'ema', 'ema_scores', 'moving_average', 'moving_averaged_scores', 'scores', 'score', 'state', 'running'],
  },
  uids: {
    label: 'Miner number',
    meaning: 'The position of each miner, starting at 0',
    aliases: ['uid', 'miner_uids', 'miner_uid', 'ids'],
  },
});

const TABLE = new Map(Object.entries(SIGNALS).flatMap(([name, { aliases }]) => [name, ...aliases].map((alias) => [alias, name])));

export function signalFor(name) {
  const plain = name.toLowerCase().replace(/^_+|_+$/g, '');
  if (TABLE.has(plain)) return TABLE.get(plain);
  const trimmed = plain.replace(/^(avg|mean|miner|raw|new|current|median|total|num|n)_/, '').replace(/_(score|scores|avg|mean|list|array|arr|s|sec|seconds)$/, '');
  if (TABLE.has(trimmed)) return TABLE.get(trimmed);
  const parts = plain.split('_');
  return [...parts].reverse().map((part) => TABLE.get(part)).find(Boolean) ?? null;
}
