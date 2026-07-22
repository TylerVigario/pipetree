import type { Command } from "commander";
import { register as registerDb } from "./db";
import { register as registerData } from "./data";
import { register as registerSysconfig } from "./sysconfig";

export function register(program: Command): void {
  registerDb(program);
  registerData(program);
  registerSysconfig(program);
}
