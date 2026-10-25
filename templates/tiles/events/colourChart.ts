export interface ChartColour {
  code: string;
  hex: string;
}

export const COLOUR_CHART: ChartColour[] = [
  { code: "000", hex: "#f3efe6" },
  { code: "001", hex: "#59371c" },
  { code: "002", hex: "#dec457" },
  { code: "003", hex: "#e1c857" },
  { code: "004", hex: "#90231f" },
  { code: "005", hex: "#202343" },
  { code: "006", hex: "#849156" },
  { code: "007", hex: "#5a5c50" },
  { code: "008", hex: "#693136" },
  { code: "009", hex: "#986463" },
  { code: "010", hex: "#454980" },
  { code: "011", hex: "#394426" },
  { code: "012", hex: "#324427" },
  { code: "013", hex: "#5c2a35" },
  { code: "014", hex: "#3d1c1b" },
  { code: "015", hex: "#962020" },
  { code: "016", hex: "#1f2c3f" },
  { code: "017", hex: "#793c27" },
  { code: "018", hex: "#9c5e33" },
  { code: "019", hex: "#caa352" },
  { code: "020", hex: "#c16828" },
  { code: "021", hex: "#62415c" },
  { code: "022", hex: "#52565b" },
  { code: "023", hex: "#7b9786" },
  { code: "024", hex: "#768d44" },
  { code: "025", hex: "#2e4240" },
  { code: "026", hex: "#637d91" },
  { code: "027", hex: "#914c2e" },
  { code: "028", hex: "#7c4d2b" },
];

export function chartColour(code: string): ChartColour | undefined {
  return COLOUR_CHART.find((colour) => colour.code === code);
}
