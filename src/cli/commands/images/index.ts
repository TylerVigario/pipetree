import type { Command } from "commander";
import { register as registerGenerate } from "./generate";
import { register as registerProcessMetadata } from "./process-metadata";

export function registerImages(program: Command): void {
  registerGenerate(program);
  registerProcessMetadata(program);
}
