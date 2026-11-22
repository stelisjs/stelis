declare module "*.jpg" {
  const src: string;
  export default src;
}

interface ImportMeta {
  glob<T>(
    pattern: string,
    options: { eager: true; import: "default" },
  ): Record<string, T>;
}
