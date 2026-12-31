import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  Container,
  mixColors,
  rgbColor,
  CURSOR_MARKER,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  sliceByColumn,
} from "@earendil-works/pi-tui";

type MenuUI = Pick<ExtensionUIContext, "theme" | "getTheme">;
const DEFAULT_BACKGROUND = "\x1b[49m";
const BLACK = rgbColor(0, 0, 0);
const WHITE = rgbColor(255, 255, 255);

export function fillRow(line: string, width: number): string {
  let clipped = truncateToWidth(line, width, "");
  if (line.includes(CURSOR_MARKER) && !clipped.includes(CURSOR_MARKER)) {
    const column = Math.max(0, width - 1);
    clipped =
      sliceByColumn(clipped, 0, column) +
      CURSOR_MARKER +
      sliceByColumn(clipped, column, 1);
  }
  return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}
export function selectedRow(line: string, width: number, theme: any): string {
  return theme.bg(
    "selectedBg",
    theme.bold(
      theme.fg(
        "text",
        fillRow(
          stripTerminalSequences(line).replace(/^(\s*)[→›❯](?=\s)/, "$1›"),
          width,
        ),
      ),
    ),
  );
}
export function promptBackground({ theme, getTheme }: MenuUI): string {
  const fill = theme.getBgAnsi("userMessageBg");
  if (theme.name !== "system" || fill === DEFAULT_BACKGROUND) return fill;

  // Pi resolves an empty background token to the terminal's reported color.
  const defaults = getTheme("terminal-ansi");
  if (defaults?.getBgAnsi("toolPendingBg") !== DEFAULT_BACKGROUND)
    return DEFAULT_BACKGROUND;
  const light = theme.appearance === "light";
  const shade = mixColors(
    defaults.colors.toolPendingBg,
    light ? BLACK : WHITE,
    light ? 0.04 : 0.12,
    "srgb",
  );
  return backgroundAnsi(shade, theme.getColorMode());
}

export function promptRow(line: string, width: number, fill: string): string {
  const row = fillRow(line.replace(/^(\s*)>(?=\s)/, "$1›"), width);
  return fill + row + DEFAULT_BACKGROUND;
}

// Transform only presentation. Each output row maps back to the native row so
// clicks still reach the original input, settings list, or nested submenu.
export function pickerRows(
  native: string[],
  width: number,
  ui: MenuUI,
  searchRow = -1,
) {
  const { theme } = ui;
  const markerLine = native.find((line) =>
    /^\s*[→›❯]\s/.test(stripTerminalSequences(line)),
  );
  const inputPadding = markerLine
    ? stripTerminalSequences(markerLine).match(/^(\s*)/)![1].length
    : 0;
  const rows: string[] = [];
  const map: Array<number | undefined> = [];
  for (let i = 0; i < native.length; i++) {
    const plain = stripTerminalSequences(native[i]);
    if (i === searchRow || /^[─━═]+$/.test(plain.trim())) continue;
    rows.push(
      /^\s*[→›❯]\s/.test(plain)
        ? selectedRow(native[i], width, theme)
        : truncateToWidth(native[i], width, ""),
    );
    map.push(i);
  }
  while (rows.length && !stripTerminalSequences(rows[0]).trim()) {
    rows.shift();
    map.shift();
  }
  while (rows.length && !stripTerminalSequences(rows.at(-1)!).trim()) {
    rows.pop();
    map.pop();
  }
  if (searchRow >= 0) {
    const fill = promptBackground(ui);
    rows.push(
      promptRow("", width, fill),
      promptRow(" ".repeat(inputPadding) + native[searchRow], width, fill),
      promptRow("", width, fill),
    );
    map.push(undefined, searchRow, undefined);
  }
  return { rows, map, inputPadding };
}

function searchOffset(picker: any, input: any): number | undefined {
  const layout = picker.childLines;
  let offset = 0;
  if (layout) {
    const index = layout.children?.indexOf(input) ?? -1;
    if (index < 0) return undefined;
    for (let i = 0; i < index; i++) {
      // New layouts can nest containers. Older layouts store flat row arrays.
      const entry = layout.entries?.[i];
      const height =
        entry?.childLines?.height ??
        entry?.lines?.length ??
        layout.parts?.[i]?.length;
      if (height === undefined) return undefined;
      offset += height;
    }
    return offset;
  }
  for (const child of picker.mouseLayout?.children ?? []) {
    if (child.component === input) return offset;
    offset += child.height;
  }
}

export class PickerLayout extends Container {
  private map: Array<number | undefined> = [];
  private nativeHeight = 0;
  private searchRow = -1;
  private inputPadding = 0;
  constructor(
    private native: any,
    private ui: () => MenuUI,
  ) {
    super();
    this.addChild(native);
  }
  render(width: number): string[] {
    let native = this.native.render(width);
    this.nativeHeight = native.length;
    // The cursor can be absent before focus or when the input is very narrow.
    const input = this.native.searchInput;
    let searchRow = native.findIndex((line: string) =>
      line.includes(CURSOR_MARKER),
    );
    if (input && searchRow < 0) {
      const offset = searchOffset(this.native, input);
      if (offset !== undefined && offset < native.length) {
        searchRow = offset;
        if (input.focused) {
          // Pi caches rendered rows. Insert the marker only in our own copy.
          native = native.slice();
          native[searchRow] = CURSOR_MARKER + native[searchRow];
        }
      }
    }
    const layout = pickerRows(native, width, this.ui(), searchRow);
    this.map = layout.map;
    this.searchRow = searchRow;
    this.inputPadding = layout.inputPadding;
    return layout.rows;
  }
  handleMouse(event: any): any {
    const y = this.map[event.y];
    if (y === undefined) return undefined;
    return this.native.handleMouse?.({
      ...event,
      y,
      x: event.x - (y === this.searchRow ? this.inputPadding : 0),
      height: this.nativeHeight,
    });
  }
}
