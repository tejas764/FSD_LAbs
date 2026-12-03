import { analyze } from './analysis.js';

self.onmessage = ({ data }) => {
  try {
    const start = performance.now();
    const result = analyze(data.records, data.threshold, data.passes, percent => {
      self.postMessage({ type: 'progress', percent });
    });
    self.postMessage({ type: 'result', result, computeMs: performance.now() - start });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
