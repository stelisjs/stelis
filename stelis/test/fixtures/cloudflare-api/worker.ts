import { runApi } from "../../../src/platforms/cloudflare/index.ts";
import config from "./config.ts";

export const { Log, worker } = runApi(config, ["server"]);
export default worker;
