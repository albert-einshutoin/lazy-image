import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const mod = require('./index.js');

// Re-export all named exports from the CJS module
export const {
  ImageEngine,
  ErrorCategory,
  ErrorCode,
  inspect,
  inspectFile,
  inspectFileAsync,
  supportedInputFormats,
  supportedOutputFormats,
  version,
  compilerIdentity,
  getErrorCategory,
  processBatchChunked,
  createStreamingPipeline,
  resolveEncodeProfile,
  compileArtifactPlan,
  compileImage,
  planImage,
} = mod;

// Default export for convenience
export default mod;
