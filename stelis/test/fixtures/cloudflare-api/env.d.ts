declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("./worker.ts");
  }
  interface Env {
    LOG: DurableObjectNamespace;
    FILES: R2Bucket;
    STELIS_TOKEN: string;
  }
}
