import type { RouterState, StoredRouterState } from "../ports/router-state.js";

export class MemoryRouterState implements RouterState {
  #state: StoredRouterState | undefined;

  async load(): Promise<StoredRouterState | undefined> {
    return this.#state === undefined ? undefined : structuredClone(this.#state);
  }

  async save(state: StoredRouterState): Promise<void> {
    this.#state = structuredClone(state);
  }
}
