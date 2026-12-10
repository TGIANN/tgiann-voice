/**
 * FiveM exports without the bare `exports` identifier. A source file that mentions `exports` is treated as
 * CommonJS by the bundler and wrapped in its own `(exports) =>` scope, which hides the FiveM function.
 * Shared by the client and server helpers.
 */

// oxlint-disable-next-line typescript/no-explicit-any -- export handlers take whatever their contract declares
type ExportHandler = (...args: any[]) => unknown;

/** Names registered by name (not as the other-case twin): a twin never replaces one of them. */
const named = new Set<string>();

/**
 * Registers an export under `name` and under its twin with the first letter's case swapped (`GetItems` and
 * `getItems`), so scripts written for either style find it. A name registered explicitly always wins over a twin.
 */
export function registerExport(name: string, handler: ExportHandler): void {
  named.add(name);
  globalThis.exports(name, handler);
  const first = name.charAt(0);
  const swapped =
    first === first.toUpperCase() ? first.toLowerCase() : first.toUpperCase();
  const twin = swapped + name.slice(1);
  if (twin !== name && !named.has(twin)) globalThis.exports(twin, handler);
}

/** Whether a resource is running now. */
export function isResourceStarted(resource: string): boolean {
  return GetResourceState(resource) === "started";
}

/** Answers `exports["<resource>"].<name>` for a resource name this one `provide`s: provide makes the name exist but does not alias its exports, so each export of the stood-in resource is answered through FiveM's export event. */
export function provideExport(
  resource: string,
  name: string,
  fn: ExportHandler,
): void {
  on(
    `__cfx_export_${resource}_${name}`,
    (setCallback: (fn: ExportHandler) => void) => setCallback(fn),
  );
}
