import type { Command } from "commander";
import { register as registerDispatch } from "./dispatch";

export function registerNotifications(program: Command): void {
  registerDispatch(program);
}
