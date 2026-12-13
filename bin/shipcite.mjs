#!/usr/bin/env node
/** `npx shipcite <command>`: the same commands the /shipcite skill runs, from any terminal. */
import { main } from "../src/cli/main.mjs";

await main(process.argv.slice(2));
