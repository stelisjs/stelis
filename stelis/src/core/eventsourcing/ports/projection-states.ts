export interface StoredProjection {
  position: number;
  state: unknown;
}

export interface ProjectionStates {
  load(key: string): Promise<StoredProjection | undefined>;
  save(key: string, stored: StoredProjection): Promise<void>;
}
