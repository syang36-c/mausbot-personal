# Good and Bad Tests

## Good Tests

Test observable behavior through a public interface.

```typescript
test("user can checkout with a valid cart", async () => {
  const result = await checkout(cart, paymentMethod);
  expect(result.status).toBe("confirmed");
});
```

Good tests:

- describe behavior callers care about;
- use public APIs, UI, CLI, events, tools, or persisted contracts;
- survive behavior-preserving internal refactors;
- prove one coherent outcome, using multiple related assertions when needed;
- use integration coverage only when behavior crosses a real boundary.

## Bad Tests

Do not couple tests to internal structure.

```typescript
// BAD: an internal interaction is not the caller-visible contract
test("checkout calls paymentService.process", async () => {
  await checkout(cart, paymentMethod);
  expect(paymentService.process).toHaveBeenCalled();
});
```

Red flags:

- mocking internal collaborators;
- testing private methods;
- asserting unobservable call counts or ordering;
- adding test-only production hooks;
- breaking after an internal rename with no behavior change.

Verify through the agreed public interface at the chosen seam. A database assertion is appropriate only when the schema, repository, or persisted record is itself the public contract.

## Independent Expected Results

Expected values must come from an independent source such as a known literal, worked example, spec, authoritative fixture, benchmark, or domain invariant.

```typescript
// BAD: repeats the implementation
const expected = items.reduce((sum, item) => sum + item.price, 0);
expect(calculateTotal(items)).toBe(expected);

// GOOD: independent worked result
expect(calculateTotal([{ price: 10 }, { price: 5 }])).toBe(15);
```

For numerical or scientific behavior, use an authoritative benchmark with justified tolerance, a physical or mathematical invariant, or an algorithmically independent reference.
