/**
 * Labelled pairs of errors, to measure how well grouping works.
 *
 * The label answers one question: would one fix solve both? It is given from the point of view of a
 * developer who knows the application, and not from what any algorithm would say.
 *
 * All pairs are invented, by the same author as the grouping. They follow the shape of real Node.js errors,
 * but they are no sample of production errors.
 */
export interface SampleError {
  message: string;
  stackTrace: string | null;
  errorType?: string;
}

export interface LabelledPair {
  name: string;
  same: boolean;
  a: SampleError;
  b: SampleError;
}

/** `frames` are written as "function file:line:column", or without the function for anonymous code. */
export function err(type: string, message: string, ...frames: string[]): SampleError {
  const lines = frames.map((frame) => {
    const at = frame.lastIndexOf(" ");
    // V8 writes "at async file:1:2" for code without a name.
    return at === -1 || frame.slice(0, at) === "async" ? `    at ${frame}` : `    at ${frame.slice(0, at)} (${frame.slice(at + 1)})`;
  });
  return { message, stackTrace: [`${type}: ${message}`, ...lines].join("\n") };
}

/** An error without a stack, as code that throws strings or a client in another language sends it. */
export const bare = (message: string, errorType?: string): SampleError => ({ message, stackTrace: null, errorType });

/** The same trace with other texts in it, such as another folder or line number. */
export function but(error: SampleError, message: string | null, ...changes: Array<[string, string]>): SampleError {
  let stackTrace = error.stackTrace!;
  if (message !== null) stackTrace = stackTrace.replace(error.message, () => message);
  for (const [from, to] of changes) {
    if (!stackTrace.includes(from)) throw new Error(`Not in the trace: ${from}`);
    stackTrace = stackTrace.split(from).join(to);
  }
  return { ...error, message: message ?? error.message, stackTrace };
}

export const same = (name: string, a: SampleError, b: SampleError): LabelledPair => ({ name, same: true, a, b });
export const different = (name: string, a: SampleError, b: SampleError): LabelledPair => ({ name, same: false, a, b });

export const EXPRESS = [
  "Layer.handle [as handle_request] /app/node_modules/express/lib/router/layer.js:95:5",
  "next /app/node_modules/express/lib/router/route.js:149:13",
  "Route.dispatch /app/node_modules/express/lib/router/route.js:119:3",
];
export const TICK = "process.processTicksAndRejections node:internal/process/task_queues:105:5";
