import type { Command } from "commander";
import { register as registerSweep } from "./sweep";

export function registerFiles(program: Command): void {
  registerSweep(program);
}
