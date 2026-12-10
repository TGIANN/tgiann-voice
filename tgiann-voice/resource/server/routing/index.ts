import { GlobalKey, onStop } from "lib/server";
import { createLogger } from "lib/shared";
import { ResourceName } from "common";
import { parseBackend } from "common/backend";
import { KEYS } from "common/voice";
import { backend, router } from "./backend";

const log = createLogger(ResourceName);

new GlobalKey(KEYS.backend, parseBackend).set(backend);
log.info(`voice backend: ${backend}`);

onStop(() => router.stop());
