export type PaymentProvider = "paypal" | "creem";

export type CheckoutRequest = {
  orderId: string;
  productId?: string;
  amountCents: number;
  currency: string;
  description: string;
  successUrl: string;
  cancelUrl: string;
  metadata?: Record<string, string | number | boolean | null>;
};

export type CheckoutResult = {
  provider: PaymentProvider;
  checkoutId: string;
  checkoutUrl: string;
};

export interface PaymentAdapter {
  provider: PaymentProvider;
  createCheckout(input: CheckoutRequest): Promise<CheckoutResult>;
}

export class PayPalAdapter implements PaymentAdapter {
  provider = "paypal" as const;

  constructor(private readonly accessToken: string, private readonly apiBase = "https://api-m.paypal.com") {}

  async createCheckout(input: CheckoutRequest): Promise<CheckoutResult> {
    const response = await fetch(`${this.apiBase}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: input.orderId,
            description: input.description,
            amount: {
              currency_code: input.currency,
              value: (input.amountCents / 100).toFixed(2)
            }
          }
        ],
        payment_source: {
          paypal: {
            experience_context: {
              return_url: input.successUrl,
              cancel_url: input.cancelUrl
            }
          }
        }
      })
    });
    if (!response.ok) throw new Error(`PayPal checkout failed: ${response.status}`);
    const data = (await response.json()) as { id: string; links?: Array<{ rel: string; href: string }> };
    const approval = data.links?.find((link) => link.rel === "approve")?.href;
    if (!approval) throw new Error("PayPal approval URL missing");
    return { provider: this.provider, checkoutId: data.id, checkoutUrl: approval };
  }
}

export class CreemAdapter implements PaymentAdapter {
  provider = "creem" as const;

  constructor(
    private readonly apiKey: string,
    private readonly productId: string,
    private readonly apiBase = "https://test-api.creem.io"
  ) {}

  async createCheckout(input: CheckoutRequest): Promise<CheckoutResult> {
    const response = await fetch(`${this.apiBase}/v1/checkouts`, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        product_id: input.productId ?? this.productId,
        request_id: input.orderId,
        units: 1,
        custom_price: input.amountCents,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        metadata: {
          order_id: input.orderId,
          currency: input.currency,
          description: input.description,
          ...input.metadata
        }
      })
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Creem checkout failed: ${response.status} ${errorText}`);
    }
    const data = (await response.json()) as { id: string; checkout_url: string };
    return { provider: this.provider, checkoutId: data.id, checkoutUrl: data.checkout_url };
  }
}
