import type { Mnemonic, OwnerId } from "@evolu/common";

import type { Database } from "../src/data/database";
import type { SpaceStore, SpacesStore } from "../src/data/store";
import type { Sync } from "../src/sync/engine";

declare global {
  /** Тестовая страница `e2e.html` (см. `src/e2e/harness.ts`). */
  const harness: {
    db: Database;
    spaces: SpacesStore;
    sync: Sync | null;
    restore(mnemonic: Mnemonic): Promise<void>;
    serverOwners(): Promise<string[]>;
    defaultSpaceId: string;
    space(spaceId?: string): Promise<SpaceStore>;
    sqliteTrue: 1;
    historyCount(ownerId: OwnerId): Promise<number>;
    historyOwners(): Promise<number>;
  };
}
