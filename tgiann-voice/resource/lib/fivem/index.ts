/** FiveM helpers of both sides (from @aicore8/lib, GPL-3.0, TGIANN; cut down for tgiann-voice). */
export { ByResource, caller, onStop } from "./byResource";
export { isResourceStarted, provideExport, registerExport } from "./exports";
export { createLocale } from "./locale";
export { every, type Job } from "./scheduler/every";
export {
  stateBoolean,
  stateNumber,
  stateString,
  type StateParse,
} from "./state/mirror";
