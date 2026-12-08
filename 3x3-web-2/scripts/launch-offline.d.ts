import type { Page } from "@playwright/test";

export function verifyServerBuild(
  baseUrl: string,
  directory?: string,
): Promise<void>;

export function waitForServiceWorker(
  page: Page,
  timeoutMs?: number,
): Promise<unknown>;
