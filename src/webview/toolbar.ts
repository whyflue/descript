import type { AnnotationStyle, ShapeKind, ToolId } from '../shared/model';
import { PALETTE, normalizeHexColor, shapeLabel } from '../shared/model';
import { BRAND_MARK, icon } from './icons';

export interface ToolbarSelection {
  kind: ShapeKind;
  line: number;
  endLine: number;
  orphaned: boolean;
}

export interface ToolbarState {
  tool: ToolId;
  style: AnnotationStyle;
  canUndo: boolean;
  canRedo: boolean;
  layerVisible: boolean;
  mode: 'canvas' | 'companion';
  annotationCount: number;
  orphanedCount: number;
  selection?: ToolbarSelection;
}

export interface ToolbarCallbacks {
  onTool(tool: ToolId): void;
  onUndo(): void;
  onRedo(): void;
  onStyleChange(patch: Partial<AnnotationStyle>, final: boolean): void;
  onToggleLayer(): void;
  onClearAll(): void;
  onAddImage(): void;
}

interface ToolDefinition {
  id: ToolId;
  label: string;
  key: string;
  icon: string;
}

const TOOLS: ToolDefinition[] = [
  { id: 'select', label: 'Select', key: 'V', icon: 'select' },
  { id: 'pencil', label: 'Freehand', key: 'P', icon: 'pencil' },
  { id: 'line', label: 'Line', key: 'L', icon: 'line' },
  { id: 'arrow', label: 'Arrow', key: 'A', icon: 'arrow' },
  { id: 'rectangle', label: 'Rectangle', key: 'R', icon: 'rectangle' },
  { id: 'ellipse', label: 'Ellipse', key: 'O', icon: 'ellipse' },
  { id: 'text', label: 'Text', key: 'T', icon: 'text' },
  { id: 'note', label: 'Sticky note', key: 'N', icon: 'note' },
  { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser' },
];

export class Toolbar {
  private readonly toolbarRow: HTMLElement;
  private readonly stylePanel: HTMLElement;
  private readonly helpPopover: HTMLElement;
  private readonly toolButtons = new Map<ToolId, HTMLButtonElement>();
  private readonly swatches = new Map<string, HTMLButtonElement>();
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly styleButton: HTMLButtonElement;
  private readonly layerButton: HTMLButtonElement;
  private readonly helpButton: HTMLButtonElement;
  private readonly colorIndicator: HTMLElement;
  private readonly modePill: HTMLElement;
  private readonly styleSubtitle: HTMLElement;
  private readonly styleHint: HTMLElement;
  private readonly strokeColorInput: HTMLInputElement;
  private readonly fillToggle: HTMLInputElement;
  private readonly fillControls: HTMLElement;
  private readonly fillColorInput: HTMLInputElement;
  private readonly widthInput: HTMLInputElement;
  private readonly widthValue: HTMLElement;
  private readonly opacityInput: HTMLInputElement;
  private readonly opacityValue: HTMLElement;
  private readonly fillOpacityInput: HTMLInputElement;
  private readonly fillOpacityValue: HTMLElement;
  private readonly fontInput: HTMLInputElement;
  private readonly fontValue: HTMLElement;
  private readonly dashButtons = new Map<AnnotationStyle['dash'], HTMLButtonElement>();
  private readonly arrowButtons = new Map<AnnotationStyle['arrowHead'], HTMLButtonElement>();
  private readonly clearButton: HTMLButtonElement;
  private clearArmed = false;
  private clearTimer: ReturnType<typeof setTimeout> | undefined;
  private state: ToolbarState;

  constructor(
    private readonly root: HTMLElement,
    private readonly callbacks: ToolbarCallbacks,
    initial: ToolbarState,
  ) {
    this.state = initial;
    this.toolbarRow = element('div', 'toolbar-row');
    const bar = element('div', 'descript-toolbar');
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Descript annotation tools');

    const brand = element('div', 'brand');
    brand.title = 'Descript — Visualize your code';
    const mark = element('span', 'brand-mark');
    mark.innerHTML = BRAND_MARK;
    const word = element('span', 'brand-word');
    word.textContent = 'Descript';
    const tagline = document.createElement('small');
    tagline.textContent = 'Visualize your code';
    word.append(tagline);
    brand.append(mark, word);
    bar.append(brand, divider());

    const toolGroup = element('div', 'tool-group');
    for (const tool of TOOLS) {
      const button = iconButton('tool-button', tool.icon, `${tool.label} (${tool.key})`, () => this.callbacks.onTool(tool.id));
      button.dataset.tooltip = `${tool.label} · ${tool.key}`;
      button.dataset.tool = tool.id;
      this.toolButtons.set(tool.id, button);
      toolGroup.append(button);
    }
    bar.append(toolGroup, divider());

    this.styleButton = iconButton('toolbar-action style-trigger', 'palette', 'Annotation style', () => this.toggleStylePanel());
    this.colorIndicator = element('span', 'color-indicator');
    const styleLabel = element('span', 'style-trigger-label');
    styleLabel.textContent = 'Style';
    this.styleButton.append(this.colorIndicator, styleLabel);
    this.styleButton.dataset.tooltip = 'Style';
    bar.append(this.styleButton);

    this.undoButton = iconButton('toolbar-action', 'undo', 'Undo annotation (Ctrl+Z)', () => this.callbacks.onUndo());
    this.undoButton.dataset.tooltip = 'Undo · Ctrl+Z';
    this.redoButton = iconButton('toolbar-action', 'redo', 'Redo annotation (Ctrl+Shift+Z)', () => this.callbacks.onRedo());
    this.redoButton.dataset.tooltip = 'Redo · Ctrl+Shift+Z';
    bar.append(this.undoButton, this.redoButton, divider());

    const imageButton = iconButton('toolbar-action', 'imagePlus', 'Add image or screenshot', () => this.callbacks.onAddImage());
    imageButton.dataset.tooltip = 'Add image';
    this.layerButton = iconButton('toolbar-action is-on', 'eye', 'Toggle annotation layer', () => this.callbacks.onToggleLayer());
    this.layerButton.dataset.tooltip = 'Show/hide annotations';
    this.helpButton = iconButton('toolbar-action', 'help', 'Shortcuts and help', () => this.toggleHelp());
    this.helpButton.dataset.tooltip = 'Shortcuts';
    bar.append(imageButton, this.layerButton, this.helpButton);

    const spacer = element('span', 'toolbar-spacer');
    bar.append(spacer);
    this.modePill = element('span', 'mode-pill');
    this.modePill.title = 'The source editor remains the primary editing environment.';
    this.modePill.append(element('span', 'dot'), document.createTextNode('Canvas'));
    bar.append(this.modePill);

    this.toolbarRow.append(bar);

    // Style panel ---------------------------------------------------------
    this.stylePanel = element('div', 'style-panel');
    this.stylePanel.hidden = true;
    const header = element('div', 'panel-header');
    const headerText = element('div');
    const title = element('div', 'panel-title');
    title.textContent = 'Annotation style';
    this.styleSubtitle = element('div', 'panel-subtitle');
    this.styleSubtitle.textContent = 'Default style for new annotations';
    headerText.append(title, this.styleSubtitle);
    const close = iconButton('panel-close', 'close', 'Close style panel', () => this.setStylePanel(false));
    close.innerHTML = icon('close', 14);
    header.append(headerText, element('span', 'spacer'), close);
    const body = element('div', 'panel-body');

    const strokeSection = section('Stroke color');
    const swatchGrid = element('div', 'swatch-grid');
    for (const color of PALETTE) {
      const swatch = element('button', 'swatch');
      swatch.type = 'button';
      swatch.style.background = color;
      swatch.title = color;
      swatch.setAttribute('aria-label', `Stroke color ${color}`);
      swatch.addEventListener('click', () => this.callbacks.onStyleChange({ stroke: color }, true));
      this.swatches.set(color.toLowerCase(), swatch);
      swatchGrid.append(swatch);
    }
    this.strokeColorInput = colorInput('Custom stroke color', '#3B82F6');
    this.strokeColorInput.addEventListener('input', () =>
      this.callbacks.onStyleChange({ stroke: normalizeHexColor(this.strokeColorInput.value, '#3B82F6') }, false),
    );
    this.strokeColorInput.addEventListener('change', () =>
      this.callbacks.onStyleChange({ stroke: normalizeHexColor(this.strokeColorInput.value, '#3B82F6') }, true),
    );
    swatchGrid.append(this.strokeColorInput);
    strokeSection.append(swatchGrid);
    body.append(strokeSection);

    const widthSection = section('Stroke width');
    const widthRow = element('div', 'style-label-row');
    this.widthValue = element('span', 'style-value');
    widthRow.append(labelSpan('Thickness'), this.widthValue);
    this.widthInput = rangeInput(0.5, 20, 0.5, 2);
    this.widthInput.addEventListener('input', () => {
      const value = Number(this.widthInput.value);
      this.widthValue.textContent = `${format(value)} px`;
      this.callbacks.onStyleChange({ strokeWidth: value }, false);
    });
    this.widthInput.addEventListener('change', () => this.callbacks.onStyleChange({ strokeWidth: Number(this.widthInput.value) }, true));
    widthSection.append(widthRow, this.widthInput);
    body.append(widthSection);

    const opacitySection = section('Opacity');
    const opacityRow = element('div', 'style-label-row');
    this.opacityValue = element('span', 'style-value');
    opacityRow.append(labelSpan('Stroke opacity'), this.opacityValue);
    this.opacityInput = rangeInput(0.05, 1, 0.01, 1);
    this.opacityInput.addEventListener('input', () => {
      const value = Number(this.opacityInput.value);
      this.opacityValue.textContent = `${Math.round(value * 100)}%`;
      this.callbacks.onStyleChange({ opacity: value }, false);
    });
    this.opacityInput.addEventListener('change', () => this.callbacks.onStyleChange({ opacity: Number(this.opacityInput.value) }, true));
    opacitySection.append(opacityRow, this.opacityInput);
    body.append(opacitySection);

    const dashSection = section('Line style');
    const dashGroup = element('div', 'segmented');
    for (const [value, label] of [
      ['solid', 'Solid'],
      ['dashed', 'Dashed'],
      ['dotted', 'Dotted'],
    ] as const) {
      const button = segment(label, () => this.callbacks.onStyleChange({ dash: value }, true));
      this.dashButtons.set(value, button);
      dashGroup.append(button);
    }
    dashSection.append(dashGroup);
    body.append(dashSection);

    const fillSection = section('Fill');
    const fillRow = element('div', 'toggle-row');
    const fillLabel = labelSpan('Fill shape');
    const switchLabel = element('label', 'switch');
    this.fillToggle = document.createElement('input');
    this.fillToggle.type = 'checkbox';
    this.fillToggle.setAttribute('aria-label', 'Fill shape');
    const track = element('span', 'track');
    switchLabel.append(this.fillToggle, track);
    fillRow.append(fillLabel, switchLabel);
    this.fillControls = element('div', 'color-pair');
    this.fillColorInput = colorInput('Fill color', '#3B82F6');
    this.fillColorInput.addEventListener('input', () => {
      const color = normalizeHexColor(this.fillColorInput.value, '#3B82F6');
      this.callbacks.onStyleChange({ fill: color }, false);
    });
    this.fillColorInput.addEventListener('change', () => {
      const color = normalizeHexColor(this.fillColorInput.value, '#3B82F6');
      this.callbacks.onStyleChange({ fill: color }, true);
    });
    const fillOpacityWrap = element('div', 'fill-value');
    const fillOpacityRow = element('div', 'style-label-row');
    this.fillOpacityValue = element('span', 'style-value');
    fillOpacityRow.append(labelSpan('Fill opacity'), this.fillOpacityValue);
    this.fillOpacityInput = rangeInput(0.03, 1, 0.01, 0.14);
    this.fillOpacityInput.addEventListener('input', () => {
      const value = Number(this.fillOpacityInput.value);
      this.fillOpacityValue.textContent = `${Math.round(value * 100)}%`;
      this.callbacks.onStyleChange({ fillOpacity: value }, false);
    });
    this.fillOpacityInput.addEventListener('change', () =>
      this.callbacks.onStyleChange({ fillOpacity: Number(this.fillOpacityInput.value) }, true),
    );
    fillOpacityWrap.append(fillOpacityRow, this.fillOpacityInput);
    this.fillControls.append(this.fillColorInput, fillOpacityWrap);
    this.fillToggle.addEventListener('change', () => {
      const fill = this.fillToggle.checked ? normalizeHexColor(this.fillColorInput.value, '#3B82F6') : null;
      this.callbacks.onStyleChange({ fill }, true);
    });
    fillSection.append(fillRow, this.fillControls);
    body.append(fillSection);

    const textSection = section('Text');
    const textRow = element('div', 'style-label-row');
    this.fontValue = element('span', 'style-value');
    textRow.append(labelSpan('Font size'), this.fontValue);
    this.fontInput = rangeInput(8, 48, 1, 15);
    this.fontInput.addEventListener('input', () => {
      const value = Number(this.fontInput.value);
      this.fontValue.textContent = `${value}px`;
      this.callbacks.onStyleChange({ fontSize: value }, false);
    });
    this.fontInput.addEventListener('change', () => this.callbacks.onStyleChange({ fontSize: Number(this.fontInput.value) }, true));
    textSection.append(textRow, this.fontInput);
    body.append(textSection);

    const arrowSection = section('Arrow head');
    const arrowGroup = element('div', 'segmented');
    for (const [value, label] of [
      ['end', 'End'],
      ['both', 'Both ends'],
    ] as const) {
      const button = segment(label, () => this.callbacks.onStyleChange({ arrowHead: value }, true));
      this.arrowButtons.set(value, button);
      arrowGroup.append(button);
    }
    arrowSection.append(arrowGroup);
    body.append(arrowSection);

    const footer = element('div', 'panel-footer');
    this.styleHint = element('span', 'panel-hint');
    this.styleHint.textContent = 'New annotations use these settings.';
    this.clearButton = element('button', 'clear-link');
    this.clearButton.type = 'button';
    this.clearButton.textContent = 'Clear all';
    this.clearButton.addEventListener('click', () => this.handleClearClick());
    footer.append(this.styleHint, this.clearButton);
    this.stylePanel.append(header, body, footer);

    // Help popover --------------------------------------------------------
    this.helpPopover = element('div', 'help-popover');
    this.helpPopover.hidden = true;
    const helpTitle = document.createElement('h3');
    helpTitle.textContent = 'Descript shortcuts';
    const grid = element('div', 'shortcut-grid');
    const shortcuts: Array<[string, string]> = [
      ['V', 'Select and move'],
      ['P', 'Freehand'],
      ['L / A', 'Line / arrow'],
      ['R / O', 'Rectangle / ellipse'],
      ['T / N', 'Text / sticky note'],
      ['E', 'Eraser'],
      ['⌘/Ctrl Z', 'Undo annotation'],
      ['⇧⌘/Ctrl Z', 'Redo annotation'],
      ['Delete', 'Remove selection'],
      ['Esc', 'Deselect / stop drawing'],
      ['Ctrl V', 'Paste image'],
      ['Shift+drag', 'Constrain shape'],
    ];
    for (const [keys, description] of shortcuts) {
      const kbd = element('span', 'kbd');
      kbd.textContent = keys;
      grid.append(kbd, textSpan(description));
    }
    const helpNote = element('p', 'help-note');
    helpNote.textContent =
      'Annotations are anchored to the code beneath them and follow edits. If code disappears, annotations are kept and marked orphaned.';
    this.helpPopover.append(helpTitle, grid, helpNote);

    this.root.append(this.toolbarRow, this.stylePanel, this.helpPopover);
    this.update(initial);
  }

  update(state: ToolbarState): void {
    this.state = state;
    for (const [id, button] of this.toolButtons) {
      const active = id === state.tool;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    this.undoButton.disabled = !state.canUndo;
    this.redoButton.disabled = !state.canRedo;
    this.undoButton.title = state.canUndo ? 'Undo annotation (Ctrl+Z)' : 'Nothing to undo';
    this.redoButton.title = state.canRedo ? 'Redo annotation (Ctrl+Shift+Z)' : 'Nothing to redo';
    this.colorIndicator.style.background = state.style.stroke;
    this.layerButton.classList.toggle('is-on', state.layerVisible);
    this.layerButton.innerHTML = icon(state.layerVisible ? 'eye' : 'eyeOff', 17);
    this.layerButton.setAttribute('aria-pressed', String(state.layerVisible));
    this.modePill.classList.toggle('is-companion', state.mode === 'companion');
    this.modePill.lastChild?.remove();
    this.modePill.append(document.createTextNode(state.mode === 'companion' ? 'Companion' : 'Canvas'));

    const selection = state.selection;
    this.styleSubtitle.textContent = selection
      ? `${shapeLabel(selection.kind)} · ${selection.endLine > selection.line ? `lines ${selection.line}–${selection.endLine}` : `line ${selection.line}`}${
          selection.orphaned ? ' · orphaned' : ''
        }`
      : 'Default style for new annotations';
    this.styleHint.textContent = selection
      ? 'Changes apply to the selected annotation.'
      : 'New annotations use these settings.';
    this.clearButton.hidden = state.annotationCount === 0;
    if (state.annotationCount === 0 && this.clearArmed) this.resetClear();

    const strokeLower = state.style.stroke.toLowerCase();
    for (const [color, swatch] of this.swatches) {
      swatch.classList.toggle('is-selected', color === strokeLower);
    }
    if (document.activeElement !== this.strokeColorInput) {
      this.strokeColorInput.value = normalizeHexColor(state.style.stroke, '#3B82F6');
    }
    setRange(this.widthInput, state.style.strokeWidth);
    this.widthValue.textContent = `${format(state.style.strokeWidth)} px`;
    setRange(this.opacityInput, state.style.opacity);
    this.opacityValue.textContent = `${Math.round(state.style.opacity * 100)}%`;
    const hasFill = state.style.fill !== null;
    this.fillToggle.checked = hasFill;
    this.fillControls.classList.toggle('is-disabled', !hasFill);
    this.fillColorInput.disabled = !hasFill;
    this.fillOpacityInput.disabled = !hasFill;
    if (document.activeElement !== this.fillColorInput) {
      this.fillColorInput.value = normalizeHexColor(state.style.fill ?? '#3B82F6', '#3B82F6');
    }
    setRange(this.fillOpacityInput, state.style.fillOpacity);
    this.fillOpacityValue.textContent = `${Math.round(state.style.fillOpacity * 100)}%`;
    setRange(this.fontInput, state.style.fontSize);
    this.fontValue.textContent = `${Math.round(state.style.fontSize)}px`;
    for (const [dash, button] of this.dashButtons) button.classList.toggle('is-active', dash === state.style.dash);
    for (const [head, button] of this.arrowButtons) button.classList.toggle('is-active', head === state.style.arrowHead);
  }

  toggleStylePanel(): void {
    this.setStylePanel(this.stylePanel.hidden);
  }

  setStylePanel(open: boolean): void {
    this.stylePanel.hidden = !open;
    this.styleButton.classList.toggle('is-on', open);
    if (open) this.setHelp(false);
    else this.resetClear();
  }

  private handleClearClick(): void {
    if (this.state.annotationCount === 0) return;
    if (this.clearArmed) {
      this.resetClear();
      this.callbacks.onClearAll();
      return;
    }
    // Webviews cannot rely on window.confirm(), so the destructive action uses
    // a two-step inline confirmation that disarms itself after a few seconds.
    this.clearArmed = true;
    this.clearButton.textContent = 'Confirm clear?';
    this.clearButton.classList.add('is-armed');
    this.clearTimer = setTimeout(() => this.resetClear(), 3200);
  }

  private resetClear(): void {
    if (this.clearTimer) clearTimeout(this.clearTimer);
    this.clearTimer = undefined;
    this.clearArmed = false;
    this.clearButton.textContent = 'Clear all';
    this.clearButton.classList.remove('is-armed');
  }

  toggleHelp(): void {
    this.setHelp(this.helpPopover.hidden);
  }

  setHelp(open: boolean): void {
    this.helpPopover.hidden = !open;
    this.helpButton.classList.toggle('is-on', open);
    if (open) this.setStylePanel(false);
  }

  isOverlayOpen(): boolean {
    return !this.stylePanel.hidden || !this.helpPopover.hidden;
  }

  closeOverlays(): void {
    this.setStylePanel(false);
    this.setHelp(false);
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function textSpan(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

function labelSpan(text: string): HTMLSpanElement {
  const span = element('span', 'style-label');
  span.textContent = text;
  return span;
}

function divider(): HTMLElement {
  return element('div', 'toolbar-divider');
}

function iconButton(className: string, iconName: string, label: string, onClick: () => void): HTMLButtonElement {
  const button = element('button', className);
  button.type = 'button';
  button.innerHTML = icon(iconName, 17);
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

function section(label: string): HTMLElement {
  const node = element('div', 'style-section');
  const heading = element('div', 'style-label-row');
  const text = labelSpan(label);
  heading.append(text);
  node.append(heading);
  return node;
}

function rangeInput(min: number, max: number, step: number, value: number): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  return input;
}

function colorInput(label: string, value: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'color';
  input.className = 'color-input';
  input.value = value;
  input.title = label;
  input.setAttribute('aria-label', label);
  return input;
}

function segment(label: string, onClick: () => void): HTMLButtonElement {
  const button = element('button', 'segment-button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

function setRange(input: HTMLInputElement, value: number): void {
  if (document.activeElement === input) return;
  input.value = String(value);
}

function format(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
