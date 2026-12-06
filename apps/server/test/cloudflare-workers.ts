// Native Worker tracing is unavailable in Node; run the same callbacks without recording telemetry.
const span = {
  isTraced: false,
  setAttribute() {
    return this;
  },
  setStatus() {
    return this;
  },
} as unknown as Span;

export const tracing: Pick<Tracing, 'enterSpan'> = {
  enterSpan(_name, callback, ...args) {
    return callback(span, ...args);
  },
};
