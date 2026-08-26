# Creem Test Product

Use one Creem product for OutbidProduct. The product price can be set to `$1` in Creem, while the actual checkout amount is passed by the Worker through `custom_price` based on the amount shown on OutbidProduct.

## Recommended Product

Name:

```text
OutbidProduct Weekly Listing
```

Short description:

```text
A one-week product listing on OutbidProduct, active until the current Week ends on Wednesday at 00:00 UTC.
```

Use this description. It is clearer and lower risk than the previous "Featured Weekly Listing" variant because the current product sells one transparent weekly listing/placement right with dynamic amount-based ranking, not a separate guaranteed featured advertising service.

Long description / checkout description:

```text
Submit one public website, product page, app page, SaaS, AI tool, developer tool, service page, or online business URL to the current OutbidProduct Week. The listing displays fetched product metadata such as title, description, favicon or app icon, the submitted URL, listing amount, timestamp, and click count when available. Placement is calculated from the amount paid during the current Week and successful payment time. The listing expires when the current Week ends on Wednesday at 00:00 UTC.
```

Receipt note:

```text
Payment covers OutbidProduct weekly listing and placement only. We do not guarantee clicks, traffic, downloads, sales, leads, or conversions.
```

Suggested Creem settings:

```text
Type: Digital product
Fulfillment: Delivered by OutbidProduct after the signed Creem webhook is received
Base price: $1
Dynamic checkout amount: Sent by OutbidProduct through custom_price
Success URL: https://outbidproduct.lol/payment/success
Cancel URL: https://outbidproduct.lol/payment/cancel
Webhook URL: https://outbidproduct.lol/api/webhooks/creem
```

Required Worker variable:

```text
CREEM_PRODUCT_ID_LISTING=<the single Creem product id>
```

Use `CREEM_PRODUCT_ID_LISTING` only. The checkout amount is dynamic, so separate Creem products are not needed for different weekly amounts.

## Compliance Positioning

OutbidProduct should be described as a software-operated weekly product directory. It sells a clearly defined listing and placement right that is delivered on the site after payment confirmation. Keep checkout, receipt, Rules, Terms, Privacy, and Refund pages consistent with these boundaries:

- The purchased right is public listing and placement until Wednesday at 00:00 UTC.
- The checkout amount is the amount selected on OutbidProduct, with a minimum of `$1`.
- Clicking Claim suggests the selected product's current amount plus `$1`.
- If a URL already has amount A in the current Week and the user submits target amount B, checkout charges only B minus A.
- URL identity ignores query strings and hash fragments.
- Every verified payment must activate a listing or placement right.
- Rankings are deterministic and based on amount paid in the current Week and successful payment time.
- No copy should promise or imply guaranteed audience results, revenue, app installs, lead generation, or business outcomes.
- Submitted URLs can be reviewed and removed if they are unlawful, misleading, infringing, inaccessible, or connected to prohibited or unsupported content.

Creem review checklist reminders:

- Product, pricing, Terms of Service, Privacy Policy, Refund Policy, and support email must be visible.
- The website should clearly explain what buyers receive.
- Avoid fake testimonials, inflated user counts, and unearned badges.
- Do not accept prohibited or regulated categories through the listing flow.
