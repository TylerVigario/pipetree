import type { Command } from "commander";
import { register as registerSweep } from "./sweep";
import { register as registerTrace } from "./trace";

export function registerUploads(program: Command): void {
  registerSweep(program);
  registerTrace(program);
}
