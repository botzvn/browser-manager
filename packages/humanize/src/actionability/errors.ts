/**
 * actionability/errors.ts
 * Error hierarchy for actionability checks — mirrors Playwright internals style.
 */

export class ActionabilityError extends Error {
  readonly selector: string;
  readonly check: string;

  constructor(selector: string, check: string, message: string) {
    super(`[humanize] Element ${JSON.stringify(selector)} failed ${check} check: ${message}`);
    this.name = "ActionabilityError";
    this.selector = selector;
    this.check = check;
  }
}

export class ElementNotFoundError extends ActionabilityError {
  constructor(selector: string) {
    super(selector, "attached", "element not found in DOM");
    this.name = "ElementNotFoundError";
  }
}

export class ElementNotVisibleError extends ActionabilityError {
  constructor(selector: string) {
    super(selector, "visible", "element is not visible");
    this.name = "ElementNotVisibleError";
  }
}

export class ElementNotStableError extends ActionabilityError {
  constructor(selector: string) {
    super(selector, "stable", "element position is still changing");
    this.name = "ElementNotStableError";
  }
}
