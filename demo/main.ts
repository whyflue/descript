import '../src/webview/styles.css';
import { captureLineAnchor, splitLines } from '../src/core/anchoring';
import type {
  AssetUris,
  DocumentSnapshot,
  HostToWebviewMessage,
  InitMessage,
  WebviewConfig,
  WebviewToHostMessage,
} from '../src/shared/protocol';
import type { Annotation, AnnotationStyle } from '../src/shared/model';
import { createDefaultStyle, newId, nowIso } from '../src/shared/model';
import { DescriptApp } from '../src/webview/app';
import type { Transport } from '../src/webview/transport';

const CODE = `import { chargeCard, reserveInventory } from "./services";
import type { Cart, Customer, Order, Receipt } from "./types";

const TAX_RATE = 0.0825;
const MAX_RETRIES = 3;

export interface CheckoutResult {
  order: Order;
  receipt: Receipt;
  total: number;
}

/**
 * Turn a cart into an order. Inventory is reserved first, then the
 * payment is authorized. Every failure path releases the reservation.
 */
export class CheckoutPipeline {
  constructor(
    private readonly inventory = reserveInventory,
    private readonly payments = chargeCard,
  ) {}

  async prepare(cart: Cart, customer: Customer): Promise<CheckoutResult> {
    if (cart.items.length === 0) {
      throw new CheckoutError("cart_empty", "Add something first.");
    }

    const subtotal = cart.items.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0,
    );
    const total = roundCurrency(subtotal * (1 + TAX_RATE));

    const reservation = await this.inventory.reserve(cart.items);
    try {
      const receipt = await this.payments.authorize({
        customerId: customer.id,
        amount: total,
        currency: cart.currency,
        idempotencyKey: orderKey(cart, customer),
      });

      return {
        order: buildOrder(cart, customer, receipt, total),
        receipt,
        total,
      };
    } catch (error) {
      await reservation.release();
      throw normalizePaymentError(error);
    }
  }
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function orderKey(cart: Cart, customer: Customer): string {
  return \`\${customer.id}:\${cart.id}:\${cart.items.length}\`;
}

function buildOrder(
  cart: Cart,
  customer: Customer,
  receipt: Receipt,
  total: number,
): Order {
  return {
    id: receipt.orderId,
    customerId: customer.id,
    lines: cart.items.map((item) => ({
      sku: item.sku,
      quantity: item.quantity,
      price: item.price,
    })),
    total,
    status: "authorized",
    createdAt: new Date().toISOString(),
  };
}

function normalizePaymentError(error: unknown): Error {
  if (error instanceof Error) return error;
  return new Error("Payment authorization failed");
}

export class CheckoutError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
`;

const LINES = splitLines(CODE);
const DEMO_PARAMS = new URLSearchParams(window.location.search);
const EMPTY_DEMO = DEMO_PARAMS.has('empty');
const COMPANION_DEMO = DEMO_PARAMS.has('companion');
const CLEAN_DEMO = DEMO_PARAMS.has('clean');

function style(overrides: Partial<AnnotationStyle>): AnnotationStyle {
  return createDefaultStyle({
    stroke: '#8B5CF6',
    strokeWidth: 2,
    opacity: 1,
    fill: null,
    fillOpacity: 0.12,
    dash: 'solid',
    fontSize: 14,
    ...overrides,
  });
}

function base(
  kind: Annotation['kind'],
  line: number,
  endLine: number,
  x: number,
  y: number,
  width: number,
  height: number,
  annotationStyle: AnnotationStyle,
  extra: Partial<Annotation> = {},
): Annotation {
  const time = nowIso();
  return {
    id: newId(),
    kind,
    anchor: captureLineAnchor(LINES, line, endLine),
    x,
    y,
    width,
    height,
    style: annotationStyle,
    createdAt: time,
    updatedAt: time,
    ...extra,
  };
}

const screenshotSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="470" viewBox="0 0 760 470">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0f172a"/><stop offset="1" stop-color="#1e293b"/></linearGradient>
  <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#3b82f6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient>
</defs>
<rect width="760" height="470" rx="18" fill="url(#bg)"/>
<rect x="1" y="1" width="758" height="468" rx="17" fill="none" stroke="#334155"/>
<rect x="28" y="26" width="704" height="34" rx="8" fill="#0b1220"/>
<circle cx="49" cy="43" r="5" fill="#f87171"/><circle cx="67" cy="43" r="5" fill="#fbbf24"/><circle cx="85" cy="43" r="5" fill="#34d399"/>
<text x="112" y="48" font-family="Segoe UI, sans-serif" font-size="13" fill="#64748b">checkout-preview — staging</text>
<rect x="28" y="82" width="210" height="360" rx="12" fill="#111c31" stroke="#263449"/>
<text x="48" y="112" font-family="Segoe UI, sans-serif" font-size="12" fill="#7dd3fc" letter-spacing="1.4">ORDER SUMMARY</text>
<rect x="48" y="132" width="170" height="46" rx="8" fill="#18243a"/><text x="62" y="152" font-family="Segoe UI" font-size="11" fill="#94a3b8">Pro plan · annual</text><text x="62" y="168" font-family="Segoe UI" font-size="13" fill="#e2e8f0" font-weight="600">$312.00</text>
<rect x="48" y="188" width="170" height="46" rx="8" fill="#18243a"/><text x="62" y="208" font-family="Segoe UI" font-size="11" fill="#94a3b8">Seats</text><text x="62" y="224" font-family="Segoe UI" font-size="13" fill="#e2e8f0" font-weight="600">8 × $39</text>
<line x1="48" y1="258" x2="218" y2="258" stroke="#27364c"/>
<text x="48" y="282" font-family="Segoe UI" font-size="11" fill="#94a3b8">Tax</text><text x="218" y="282" text-anchor="end" font-family="Segoe UI" font-size="11" fill="#cbd5e1">$25.74</text>
<text x="48" y="314" font-family="Segoe UI" font-size="13" fill="#e2e8f0" font-weight="600">Total</text><text x="218" y="314" text-anchor="end" font-family="Segoe UI" font-size="17" fill="#f8fafc" font-weight="700">$337.74</text>
<rect x="48" y="348" width="170" height="36" rx="8" fill="url(#bar)"/><text x="133" y="371" text-anchor="middle" font-family="Segoe UI" font-size="12" font-weight="600" fill="#fff">Pay securely</text>
<rect x="262" y="82" width="470" height="360" rx="12" fill="#0c1628" stroke="#263449"/>
<text x="286" y="116" font-family="Segoe UI" font-size="11" fill="#64748b">PAYMENT INTENT</text>
<rect x="286" y="132" width="422" height="58" rx="8" fill="#111c31"/><text x="304" y="156" font-family="Consolas, monospace" font-size="12" fill="#93c5fd">pi_3Nx8kL2eZvKYlo2C</text><text x="304" y="174" font-family="Segoe UI" font-size="10" fill="#64748b">requires_capture · usd</text>
<rect x="286" y="204" width="202" height="88" rx="8" fill="#111c31"/><text x="304" y="228" font-family="Segoe UI" font-size="10" fill="#64748b">AUTHORIZED</text><text x="304" y="254" font-family="Segoe UI" font-size="21" fill="#f8fafc" font-weight="700">$337.74</text><text x="304" y="276" font-family="Segoe UI" font-size="10" fill="#34d399">risk score 0.04 · approved</text>
<rect x="506" y="204" width="202" height="88" rx="8" fill="#111c31"/><text x="524" y="228" font-family="Segoe UI" font-size="10" fill="#64748b">INVENTORY</text><text x="524" y="254" font-family="Segoe UI" font-size="21" fill="#f8fafc" font-weight="700">3 SKUs</text><text x="524" y="276" font-family="Segoe UI" font-size="10" fill="#34d399">reserved · 15 min TTL</text>
<rect x="286" y="310" width="422" height="64" rx="8" fill="#101d32" stroke="#1f3655"/><circle cx="308" cy="342" r="8" fill="#34d399"/><path d="m304 342 3 3 5-6" stroke="#052e1b" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/><text x="328" y="338" font-family="Segoe UI" font-size="11" fill="#cbd5e1">Receipt ready</text><text x="328" y="354" font-family="Segoe UI" font-size="10" fill="#64748b">Held until the order is persisted.</text>
<rect x="286" y="390" width="422" height="32" rx="8" fill="#0f1b2e"/><text x="304" y="410" font-family="Consolas, monospace" font-size="10" fill="#7dd3fc">POST /v1/checkout/confirm → 202</text><text x="690" y="410" text-anchor="end" font-family="Segoe UI" font-size="10" fill="#34d399">142 ms</text>
</svg>`;

const SCREENSHOT_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(screenshotSvg)}`;

function annotations(): Annotation[] {
  const list: Annotation[] = [];

  list.push(
    base('rectangle', 16, 25, 1.2, -0.15, 75, 11.6, style({
      stroke: '#8B5CF6',
      dash: 'dashed',
      fill: '#8B5CF6',
      fillOpacity: 0.07,
      strokeWidth: 1.8,
    })),
  );

  list.push(
    base('text', 28, 28, 3, -1.75, 39, 1.5, style({
      stroke: '#22C55E',
      fontSize: 13,
      textColor: '#86EFAC',
    }), { text: 'Validate the cart before reserving inventory' }),
  );

  list.push(
    base('note', 35, 39, 48, -0.6, 34, 5.4, style({
      stroke: '#D97706',
      strokeWidth: 2,
      fill: '#FBBF24',
      fillOpacity: 0.2,
      fontSize: 13,
      textColor: '#422006',
    }), {
      text: 'Guard path: if authorize() fails, release the reservation. Keep this branch covered.',
    }),
  );

  list.push(
    base('arrow', 44, 46, 13, 1.35, 20, 3.1, style({
      stroke: '#F97316',
      strokeWidth: 2.4,
      arrowHead: 'end',
    }), {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    }),
  );

  list.push(
    base('pencil', 56, 59, 2.5, 0.25, 42, 3.6, style({
      stroke: '#EC4899',
      strokeWidth: 2.2,
    }), {
      points: [
        { x: 0.04, y: 0.08 },
        { x: 0.34, y: 0.22 },
        { x: 0.68, y: 0.06 },
        { x: 0.94, y: 0.2 },
        { x: 0.97, y: 0.53 },
        { x: 0.72, y: 0.8 },
        { x: 0.35, y: 0.72 },
        { x: 0.09, y: 0.9 },
        { x: 0.02, y: 0.58 },
        { x: 0.06, y: 0.23 },
      ],
    }),
  );

  list.push(
    base('image', 46, 57, 72, 1.1, 36, 12.8, style({
      stroke: '#38BDF8',
      strokeWidth: 1.5,
      cornerRadius: 7,
    }), {
      assetPath: 'assets/checkout-flow.png',
      assetMime: 'image/png',
      assetAspect: 760 / 470,
    }),
  );

  list.push(
    base('ellipse', 70, 71, 0, 0.05, 54, 2.4, style({
      stroke: '#EAB308',
      strokeWidth: 1.8,
      dash: 'dotted',
      fill: '#EAB308',
      fillOpacity: 0.08,
    })),
  );

  const orphan = base('text', 74, 74, 5, 0, 42, 1.5, style({
    stroke: '#F87171',
    fontSize: 13,
    textColor: '#FCA5A5',
  }), { text: 'This annotation lost its anchor when the file changed' });
  orphan.anchor = {
    ...orphan.anchor,
    orphaned: true,
    orphanReason: 'unmatched',
    confidence: 0.22,
  };
  list.push(orphan);

  return list;
}

const CONFIG: WebviewConfig = {
  mode: 'canvas',
  defaultStyle: style({ stroke: '#3B82F6', fontSize: 15 }),
  maxAssetSizeMB: 15,
  autoSaveDelay: 350,
  showAnchorIndicators: true,
  annotationFontScale: 1,
  editor: {
    fontFamily: "'Cascadia Code', 'Fira Code', Consolas, monospace",
    fontSize: 13.5,
    lineHeight: 21,
    tabSize: 2,
    insertSpaces: true,
    wordWrap: false,
    fontLigatures: true,
  },
  storageDirectory: '.descript',
};

class DemoTransport implements Transport {
  private handler: ((message: HostToWebviewMessage) => void) | undefined;
  private readonly document: DocumentSnapshot = {
    uri: 'file:///demo/src/checkout.ts',
    workspaceRelativePath: 'src/checkout.ts',
    languageId: 'typescript',
    version: 1,
    text: CODE,
    eol: 'lf',
  };
  private text = CODE;
  private annotationList = EMPTY_DEMO
    ? []
    : CLEAN_DEMO
      ? annotations().filter((annotation) => !annotation.anchor.orphaned)
      : annotations();
  private revision = 0;
  private assets: AssetUris = { 'assets/checkout-flow.png': SCREENSHOT_URI };
  private selected: string | undefined;

  send(message: WebviewToHostMessage): void {
    switch (message.type) {
      case 'ready':
        queueMicrotask(() => this.initialize());
        break;
      case 'applyEdit':
        this.handleEdit(message);
        break;
      case 'annotationsCommit':
        this.annotationList = message.annotations;
        this.revision += 1;
        this.schedule(() => this.handler?.({ type: 'annotationsAck', revision: this.revision }));
        break;
      case 'saveAsset':
        this.assets = {
          ...this.assets,
          [`assets/demo-${message.requestId.slice(0, 6)}.png`]: `data:${message.mime};base64,${message.dataBase64}`,
        };
        this.schedule(() =>
          this.handler?.({
            type: 'assetSaved',
            requestId: message.requestId,
            assetPath: `assets/demo-${message.requestId.slice(0, 6)}.png`,
            assetUri: `data:${message.mime};base64,${message.dataBase64}`,
            mime: message.mime,
            bytes: Math.round((message.dataBase64.length * 3) / 4),
          }),
        );
        break;
      case 'selectAnnotation':
        this.selected = message.annotationId ?? undefined;
        break;
      case 'reanchorAnnotation': {
        const index = this.annotationList.findIndex((annotation) => annotation.id === message.annotationId);
        if (index >= 0) {
          const annotation = this.annotationList[index] as Annotation;
          const next = {
            ...annotation,
            anchor: captureLineAnchor(splitLines(this.text), message.line, message.line),
            updatedAt: nowIso(),
          };
          this.annotationList = this.annotationList.map((entry, entryIndex) => (entryIndex === index ? next : entry));
          this.revision += 1;
          this.schedule(() =>
            this.handler?.({
              type: 'annotationsUpdated',
              annotations: this.annotationList,
              assetUris: this.assets,
              revision: this.revision,
              source: 'reanchor',
            }),
          );
        }
        break;
      }
      case 'requestAddImage':
        this.schedule(() =>
          this.handler?.({
            type: 'insertImage',
            assetPath: 'assets/checkout-flow.png',
            assetUri: SCREENSHOT_URI,
            mime: 'image/png',
            aspect: 760 / 470,
          }),
        );
        break;
      case 'requestResync':
        this.initialize();
        break;
      case 'cursorChanged':
      case 'openNativeEditor':
      case 'revealInNativeEditor':
      case 'log':
      case 'error':
        break;
      default:
        break;
    }
  }

  onMessage(handler: (message: HostToWebviewMessage) => void): void {
    this.handler = handler;
  }

  private initialize(): void {
    const init: InitMessage = {
      type: 'init',
      document: this.document,
      annotations: this.annotationList,
      assetUris: this.assets,
      annotationsRevision: this.revision,
      config: { ...CONFIG, mode: COMPANION_DEMO ? 'companion' : 'canvas' },
      readOnly: COMPANION_DEMO,
      readOnlyReason: COMPANION_DEMO ? 'The source editor is open beside the canvas, so code editing is paused here.' : undefined,
      nativeEditorVisible: COMPANION_DEMO,
      selectedAnnotationId: this.selected,
    };
    this.handler?.(init);
  }

  private handleEdit(message: Extract<WebviewToHostMessage, { type: 'applyEdit' }>): void {
    if (message.baseVersion !== this.document.version) {
      this.handler?.({
        type: 'editRejected',
        editId: message.editId,
        reason: 'conflict',
        text: this.text,
        version: this.document.version,
      });
      return;
    }
    const sorted = [...message.changes].sort((a, b) => b.from - a.from);
    let text = this.text;
    for (const change of sorted) {
      text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    }
    this.text = text;
    (this.document as { text: string; version: number }).text = text;
    this.document.version += 1;
    this.handler?.({ type: 'editAck', editId: message.editId, version: this.document.version });
  }

  private schedule(task: () => void): void {
    setTimeout(task, 60);
  }
}

const root = document.getElementById('app');
if (root) {
  const app = new DescriptApp(root, new DemoTransport());
  // Debug handle for the demo harness and headless interaction tests.
  (window as unknown as { __descriptDemo?: unknown }).__descriptDemo = app;
  const scrollTop = Number(new URLSearchParams(window.location.search).get('scroll') ?? '0');
  if (Number.isFinite(scrollTop) && scrollTop > 0) {
    window.setTimeout(() => {
      document.querySelector('.cm-scroller')?.scrollTo({ top: scrollTop, behavior: 'instant' });
    }, 650);
  }
}
