import type { Command } from "commander";
import { register as registerDb } from "./db";
import { register as registerData } from "./data";
import { register as registerSysconfig } from "./sysconfig";

export { runBackupDb } from "./db";
export { runBackupData } from "./data";
export { runBackupSysconfig } from "./sysconfig";

export function register(program: Command): void {
  registerDb(program);
  registerData(program);
  registerSysconfig(program);
}
