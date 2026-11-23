import express, { type Router } from "express";
import type { MachinePresence } from "../../../core/runs/ports/machine-link.js";
import { LiveMachines } from "../../../core/runs/services/live-machines.js";
import { machineSockets, type MachineSockets } from "./machine-sockets.js";
import { storeApiRoutes, type StoreApiOptions } from "../web/store-api.js";
import { webBridge } from "./web-bridge.js";
import { serveRoutes, type ApiRoute } from "../web/web-routes.js";

export type { ServedStore } from "../web/store-api.js";

export interface StoreRoutesOptions extends StoreApiOptions {
  presence?: MachinePresence;
  idleMs?: number;
  warn?: (message: string) => void;
}

export interface StoreRoutes extends MachineSockets {
  routes: ApiRoute[];
  router: Router;
}

/**
 * Serves a project's log, run logs and signals over HTTP, and each machine's WebSocket through
 * `upgrade`, each behind `Authorization: Bearer <token>`.
 */
export function storeRoutes(options: StoreRoutesOptions): StoreRoutes {
  const warn = options.warn ?? (() => {});
  const routes = storeApiRoutes(options);
  const router = express.Router();
  router.use(webBridge(routes, serveRoutes(routes, { warn })));

  const owned = new LiveMachines();
  const sockets = machineSockets({
    watch: (wake) => options.store.watch(wake),
    signals: options.signals,
    presence: options.presence ?? owned,
    checkToken: options.checkToken,
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
    warn,
  });
  return {
    routes,
    router,
    upgrade: sockets.upgrade,
    close() {
      sockets.close();
      owned.close();
    },
  };
}
