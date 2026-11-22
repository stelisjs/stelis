const euro = new Intl.NumberFormat("hr-HR", {
  style: "currency",
  currency: "EUR",
});

export const money = (amount: number) => euro.format(amount);
export const day = (iso: string) => new Date(iso).toLocaleDateString("hr-HR");
export const cm = (length: number) => `${length.toLocaleString("hr-HR")} cm`;

export const boja = (count: number) =>
  count === 1 || count >= 5 ? "boja" : "boje";
