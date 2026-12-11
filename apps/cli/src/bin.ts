#!/usr/bin/env node
import { createProgram } from './cli.js';

const code = await createProgram().run(process.argv.slice(2));
process.exitCode = code;
