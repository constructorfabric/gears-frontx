// The next generation of the page, kept on `globalThis` under a global-registry key, so the clients
// of one page load share it, those of a second loaded copy of this package included.
const NEXT_GENERATION: unique symbol = Symbol.for('@gears-frontx/telemetry/next-generation');

/**
 * Takes the page's next generation: an integer from 0, higher than every one taken before in this
 * page load, so no two clients of the page ever have the same generation.
 */
export function takeGeneration(): number {
  const page = globalThis as { [NEXT_GENERATION]?: number };
  const taken = page[NEXT_GENERATION] ?? 0;
  page[NEXT_GENERATION] = taken + 1;
  return taken;
}
