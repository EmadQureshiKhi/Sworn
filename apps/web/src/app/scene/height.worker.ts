import { buildHeights, toHalf } from './terrain';

self.onmessage = (e: MessageEvent<{ w: number; h: number }>) => {
  const half = toHalf(buildHeights(e.data.w, e.data.h));
  (self as unknown as Worker).postMessage(half, [half.buffer]);
};
