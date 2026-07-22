import type { Command } from "commander";
import { register as registerLockOverdue } from "./lock-overdue";

export function registerSubmissions(program: Command): void {
  registerLockOverdue(program);
}
