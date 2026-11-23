declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("./worker.ts");
  }
  interface Env {
    LOG: DurableObjectNamespace;
    STELIS_TOKEN: string;
  }
}
