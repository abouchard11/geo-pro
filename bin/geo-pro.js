#!/usr/bin/env node
import { main } from "../lib/cli.js";

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`geo-pro: ${msg}\n`);
    process.exitCode = 1;
  });
