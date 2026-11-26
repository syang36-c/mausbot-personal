# When to Mock

**Module shape — dependency testing**: Use the dependency category and testing strategy already selected by a reviewed plan. When direct TDD has no settled category, read [`codebase-design/DEEPENING.md`](../codebase-design/DEEPENING.md), classify the dependency, and follow its testing strategy before introducing a double.

Prefer the category's real dependency or local substitute. Use an adapter-based double only when the category requires one and the real dependency is uncontrollable, unsafe, or unavailable.

Do not mock:

- your own classes or modules merely to isolate them;
- private helpers or internal collaborators;
- transformations that can run directly;
- call counts or ordering that callers cannot observe.

## Module Shape

Inject a dependency at its selected seam instead of constructing it inside domain logic. Add an interface or parameter only when the module-shape decision justifies that seam, not solely to replace a hidden implementation detail.

```typescript
// GOOD: the external payment adapter is replaceable at the chosen seam
function processPayment(order, paymentClient) {
  return paymentClient.charge(order.total);
}

// BAD: domain behavior constructs the external client
function processPayment(order) {
  return new StripeClient(process.env.STRIPE_KEY).charge(order.total);
}
```

Prefer operation-specific interface methods over one generic fetcher with conditional mock logic. Reuse an existing project adapter before creating another abstraction. This branch is complete when the double is justified by the dependency category and tests still cross the same public interface as callers.
