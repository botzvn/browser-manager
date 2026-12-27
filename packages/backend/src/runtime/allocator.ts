import { isPortOpen } from "./port-utils.js";

export class Allocator {
  private readonly label: string;
  private readonly max: number;
  private readonly min: number;
  readonly used = new Set<number>();

  constructor(min: number, max: number, label: string) {
    this.min = min;
    this.max = max;
    this.label = label;
  }

  reserve(value: number): void {
    this.used.add(value);
  }

  release(value: number | null | undefined): void {
    if (value !== undefined && value !== null) this.used.delete(value);
  }

  async allocatePort(): Promise<number> {
    for (let value = this.min; value <= this.max; value += 1) {
      if (this.used.has(value)) continue;

      this.used.add(value);
      if (await isPortOpen(value)) {
        this.used.delete(value);
        continue;
      }
      return value;
    }
    throw new Error(`No free ${this.label} in range ${this.min}-${this.max}`);
  }

  allocateNumber(): number {
    for (let value = this.min; value <= this.max; value += 1) {
      if (this.used.has(value)) continue;
      this.used.add(value);
      return value;
    }
    throw new Error(`No free ${this.label} in range ${this.min}-${this.max}`);
  }
}
