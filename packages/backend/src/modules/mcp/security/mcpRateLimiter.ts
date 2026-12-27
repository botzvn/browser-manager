import type { RateLimitBucket } from '../mcp.interface.js';

export class McpRateLimiter {
  private buckets: Map<string, RateLimitBucket>;
  private capacity: number;
  private refillRatePerSec: number;

  constructor(capacity = 50, windowSeconds = 60) {
    this.buckets = new Map();
    this.capacity = capacity;
    this.refillRatePerSec = capacity / windowSeconds;
  }

  checkLimit(keyId?: string | null): void {
    if (!keyId) return;

    const now = Date.now();
    let bucket = this.buckets.get(keyId);

    if (!bucket) {
      bucket = {
        lastRefill: now,
        tokens: this.capacity,
      };

      this.buckets.set(keyId, bucket);
    } else {
      const timePassedSec = (now - bucket.lastRefill) / 1000;
      bucket.tokens = Math.min(this.capacity, bucket.tokens + timePassedSec * this.refillRatePerSec);
      bucket.lastRefill = now;
    }

    if (bucket.tokens < 1) {
      throw new Error('Rate limit exceeded. Please try again later.');
    }

    bucket.tokens -= 1;
  }
}

export const mcpRateLimiter = new McpRateLimiter();
