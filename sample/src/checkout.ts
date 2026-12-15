import { chargeCard, reserveInventory } from "./services";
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
  return `${customer.id}:${cart.id}:${cart.items.length}`;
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
