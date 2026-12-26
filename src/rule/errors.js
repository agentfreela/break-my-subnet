export class RuleError extends Error {
  constructor(message, line = null) {
    super(message);
    this.name = 'RuleError';
    this.line = line;
  }
}

export function fail(message, line = null) {
  throw new RuleError(message, line);
}
